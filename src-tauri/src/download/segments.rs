//! 并行分段的续传凭据。
//!
//! 多段同时写同一个文件时，文件长度只是"最高水位"，中间可能有空洞（Qomicex 的
//! `part_meta.rs` 即为此写块位图）。因此续传一律以位图为准，文件长度只用于识别
//! 旧的顺序续传遗留文件。

use std::{fs, io, path::Path};

const MAGIC: &[u8; 8] = b"TURFBM01";
/// 1 MiB 块：校验与标记的粒度，也是空洞的回填粒度。
pub const BLOCK: u64 = 1 << 20;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BlockMap {
    total: u64,
    block: u64,
    bits: Vec<u8>,
}

impl BlockMap {
    pub fn new(total: u64) -> Self {
        Self::with_block(total, BLOCK)
    }

    pub fn with_block(total: u64, block: u64) -> Self {
        let block = block.max(1);
        let count = total.div_ceil(block) as usize;
        Self {
            total,
            block,
            bits: vec![0; count.div_ceil(8)],
        }
    }

    pub fn total(&self) -> u64 {
        self.total
    }

    pub fn is_done(&self) -> bool {
        (0..self.count()).all(|index| self.bit(index))
    }

    fn count(&self) -> usize {
        self.total.div_ceil(self.block) as usize
    }

    fn block_len(&self, index: usize) -> u64 {
        let start = index as u64 * self.block;
        (start + self.block).min(self.total) - start
    }

    fn bit(&self, index: usize) -> bool {
        self.bits
            .get(index / 8)
            .is_some_and(|byte| byte & (1 << (index % 8)) != 0)
    }

    fn set_bit(&mut self, index: usize) {
        if let Some(byte) = self.bits.get_mut(index / 8) {
            *byte |= 1 << (index % 8);
        }
    }

    pub fn is_block_done(&self, index: usize) -> bool {
        self.bit(index)
    }

    /// 标记 `[offset, offset + len)` 内被完整覆盖的块。
    ///
    /// 跨越块边界、但只覆盖块的一部分时不标记：续传按块回填，提前标记会留下
    /// 无法察觉的空洞。
    pub fn mark(&mut self, offset: u64, len: u64) {
        let end = offset.saturating_add(len).min(self.total);
        if offset >= end {
            return;
        }
        let mut index = (offset / self.block) as usize;
        while index < self.count() {
            let start = index as u64 * self.block;
            let block_end = start + self.block_len(index);
            if block_end > end {
                break;
            }
            if start >= offset {
                self.set_bit(index);
            }
            index += 1;
        }
    }

    /// 缺失区间，按连续块合并成 `[start, end)`。
    pub fn missing(&self) -> Vec<(u64, u64)> {
        let mut ranges: Vec<(u64, u64)> = Vec::new();
        for index in 0..self.count() {
            if self.is_block_done(index) {
                continue;
            }
            let start = index as u64 * self.block;
            let end = start + self.block_len(index);
            match ranges.last_mut() {
                Some(last) if last.1 == start => last.1 = end,
                _ => ranges.push((start, end)),
            }
        }
        ranges
    }

    /// 旧版本只做顺序续传，此时 `.part` 的长度可信，用它迁移出位图。
    pub fn from_prefix(total: u64, done: u64) -> Self {
        let mut map = Self::new(total);
        map.mark(0, done.min(total));
        map
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        let mut bytes = Vec::with_capacity(28 + self.bits.len());
        bytes.extend_from_slice(MAGIC);
        bytes.extend_from_slice(&self.block.to_le_bytes());
        bytes.extend_from_slice(&self.total.to_le_bytes());
        bytes.extend_from_slice(&(self.bits.len() as u32).to_le_bytes());
        bytes.extend_from_slice(&self.bits);
        fs::write(path, bytes)
    }

    pub fn load(path: &Path) -> Option<Self> {
        let raw = fs::read(path).ok()?;
        if raw.len() < 28 || &raw[..8] != MAGIC {
            return None;
        }
        let block = u64::from_le_bytes(raw[8..16].try_into().ok()?);
        let total = u64::from_le_bytes(raw[16..24].try_into().ok()?);
        if block == 0 || total == 0 {
            return None;
        }
        let count = total.div_ceil(block) as usize;
        let size = count.div_ceil(8);
        let bits = raw.get(28..28 + size)?.to_vec();
        Some(Self { total, block, bits })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_merges_contiguous_blocks() {
        let mut map = BlockMap::new(4 * BLOCK);
        assert_eq!(map.missing(), vec![(0, 4 * BLOCK)]);

        map.mark(0, BLOCK);
        map.mark(2 * BLOCK, BLOCK);
        assert_eq!(
            map.missing(),
            vec![(BLOCK, 2 * BLOCK), (3 * BLOCK, 4 * BLOCK)]
        );
        assert!(!map.is_done());
    }

    #[test]
    fn partial_block_is_not_marked() {
        let mut map = BlockMap::new(4 * BLOCK);
        map.mark(0, BLOCK / 2);
        assert_eq!(map.missing(), vec![(0, 4 * BLOCK)]);

        map.mark(0, BLOCK);
        assert_eq!(map.missing(), vec![(BLOCK, 4 * BLOCK)]);
    }

    #[test]
    fn tail_block_counts_actual_length() {
        let total = 2 * BLOCK + 123;
        let mut map = BlockMap::new(total);
        map.mark(0, total);
        assert!(map.is_done());
        assert_eq!(map.total(), total);
    }

    #[test]
    fn save_and_load_roundtrip() {
        let dir = std::env::temp_dir().join(format!("turf-map-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("file.part.map");

        let mut map = BlockMap::new(3 * BLOCK);
        map.mark(0, BLOCK);
        map.save(&path).expect("save");
        let loaded = BlockMap::load(&path).expect("load");
        assert_eq!(loaded, map);

        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn load_rejects_short_or_foreign_file() {
        let dir = std::env::temp_dir().join(format!("turf-map-bad-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("dir");
        let path = dir.join("broken.map");
        fs::write(&path, b"not a bitmap").expect("write");
        assert!(BlockMap::load(&path).is_none());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn prefix_migration_trusts_sequential_length() {
        let map = BlockMap::from_prefix(4 * BLOCK, BLOCK + 10);
        assert!(map.is_block_done(0));
        assert!(!map.is_block_done(1));
        assert_eq!(map.missing(), vec![(BLOCK, 4 * BLOCK)]);
    }
}
