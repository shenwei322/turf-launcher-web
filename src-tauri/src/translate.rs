use serde_json::Value;

const MYMEMORY: &str = "https://api.mymemory.translated.net/get";
/// 免密钥端点，按句返回 `[["译文","en"]]`；旧端点经常被限流。
const GOOGLE: &str = "https://clients5.google.com/translate_a/t";
const GOOGLE_FALLBACK: &str = "https://translate.googleapis.com/translate_a/single";
/// Edge 浏览器同款的微软翻译，国内可达性好。
const BING: &str = "https://api-edge.cognitive.microsofttranslator.com/translate";
const BING_TOKEN: &str = "https://edge.microsoft.com/translate/auth";
/// 有道网页版翻译接口，免密钥，中文支持好。
const YOUDAO: &str = "https://aidemo.youdao.com/trans";
/// 免密钥端点会拦截非浏览器 UA，统一带一个常见桌面浏览器标识。
const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/// MyMemory 匿名配额按字符计费，单次超过 500 字符会被拒绝。
const MYMEMORY_LIMIT: usize = 480;

/// 翻译目标语言。
#[derive(Clone, Copy)]
pub enum Target {
    Zh,
    En,
}

impl Target {
    fn zh(self) -> &'static str {
        match self {
            Target::Zh => "zh-CN",
            Target::En => "en",
        }
    }
}

/// 资源简介 / 正文的英译中。
pub async fn translate(http: &reqwest::Client, api: &str, text: &str) -> Result<String, String> {
    translate_to(http, api, text, Target::Zh).await
}

/// 搜索关键词的中译英。
pub async fn translate_to_en(
    http: &reqwest::Client,
    api: &str,
    text: &str,
) -> Result<String, String> {
    translate_to(http, api, text, Target::En).await
}

async fn translate_to(
    http: &reqwest::Client,
    api: &str,
    text: &str,
    target: Target,
) -> Result<String, String> {
    let text = text.trim();
    if text.is_empty() {
        return Ok(String::new());
    }

    let translated = match api {
        "google" => google(http, text, target).await?,
        "bing" => bing(http, text, target).await?,
        "youdao" => youdao(http, text, target).await?,
        _ => mymemory(http, text, target).await?,
    };
    let translated = translated.trim().to_owned();
    if translated.is_empty() {
        return Err("翻译服务没有返回内容".to_owned());
    }
    Ok(translated)
}

async fn mymemory(http: &reqwest::Client, text: &str, target: Target) -> Result<String, String> {
    let query = clamp(text, MYMEMORY_LIMIT);
    let langpair = match target {
        Target::Zh => "en|zh-CN",
        Target::En => "zh-CN|en",
    };
    let value = http
        .get(MYMEMORY)
        .query(&[("q", query.as_str()), ("langpair", langpair)])
        .send()
        .await
        .map_err(|error| format!("翻译请求失败：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("翻译响应解析失败：{error}"))?;

    let translated = value
        .pointer("/responseData/translatedText")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if translated.to_ascii_uppercase().contains("MYMEMORY WARNING") {
        return Err("MyMemory 当日免费额度已用完，可换用其他翻译接口".to_owned());
    }
    Ok(translated.to_owned())
}

async fn google(http: &reqwest::Client, text: &str, target: Target) -> Result<String, String> {
    if let Ok(out) = google_edge(http, text, target).await {
        return Ok(out);
    }
    google_single(http, text, target).await
}

/// 新端点按句返回 `[["译文","en"],["第二句","en"]]`。
async fn google_edge(http: &reqwest::Client, text: &str, target: Target) -> Result<String, String> {
    let value = http
        .get(GOOGLE)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .query(&[
            ("client", "dict-chrome-ex"),
            ("sl", "auto"),
            ("tl", target.zh()),
            ("q", text),
        ])
        .send()
        .await
        .map_err(|error| format!("翻译请求失败：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("翻译响应解析失败：{error}"))?;

    if let Some(list) = value.as_array() {
        let mut out = String::new();
        for sentence in list {
            if let Some(part) = sentence.get(0).and_then(Value::as_str) {
                out.push_str(part);
            }
        }
        if !out.is_empty() {
            return Ok(out);
        }
    }

    let sentences = value
        .get("sentences")
        .and_then(Value::as_array)
        .ok_or_else(|| "翻译响应格式异常".to_owned())?;
    let mut out = String::new();
    for sentence in sentences {
        if let Some(part) = sentence.get("trans").and_then(Value::as_str) {
            out.push_str(part);
        }
    }
    Ok(out)
}

/// 旧端点返回 `[[["译文","原文",...]],...]`，被限流时是 429。
async fn google_single(
    http: &reqwest::Client,
    text: &str,
    target: Target,
) -> Result<String, String> {
    let value = http
        .get(GOOGLE_FALLBACK)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .query(&[
            ("client", "gtx"),
            ("sl", "auto"),
            ("tl", target.zh()),
            ("dt", "t"),
            ("q", text),
        ])
        .send()
        .await
        .map_err(|error| format!("翻译请求失败：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("翻译响应解析失败：{error}"))?;

    let segments = value
        .get(0)
        .and_then(Value::as_array)
        .ok_or_else(|| "翻译响应格式异常".to_owned())?;
    let mut out = String::new();
    for segment in segments {
        if let Some(part) = segment.get(0).and_then(Value::as_str) {
            out.push_str(part);
        }
    }
    Ok(out)
}

/// Edge 翻译：先取一个短时 token，再 POST JSON。token 失败时直接报错。
async fn bing(http: &reqwest::Client, text: &str, target: Target) -> Result<String, String> {
    let token = http
        .get(BING_TOKEN)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .send()
        .await
        .map_err(|error| format!("Edge 翻译授权失败：{error}"))?
        .text()
        .await
        .map_err(|error| format!("Edge 翻译授权解析失败：{error}"))?;

    let to = match target {
        Target::Zh => "zh-Hans",
        Target::En => "en",
    };
    let body = serde_json::json!([{ "Text": text }]);
    // from 留空会被接口判为非法语言，省略该参数即自动检测源语言。
    let value = http
        .post(BING)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .header(
            reqwest::header::AUTHORIZATION,
            format!("Bearer {}", token.trim()),
        )
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .query(&[("api-version", "3.0"), ("to", to)])
        .json(&body)
        .send()
        .await
        .map_err(|error| format!("Edge 翻译请求失败：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("Edge 翻译响应解析失败：{error}"))?;

    let translated = value
        .get(0)
        .and_then(|row| row.get("translations"))
        .and_then(Value::as_array)
        .and_then(|rows| rows.first())
        .and_then(|row| row.get("text"))
        .and_then(Value::as_str)
        .ok_or_else(|| "Edge 翻译响应格式异常".to_owned())?;
    Ok(translated.to_owned())
}

/// 有道 demo 接口，按表单提交，返回 `{"trans":"译文"}` 或逐行结果。
async fn youdao(http: &reqwest::Client, text: &str, target: Target) -> Result<String, String> {
    let (from, to) = match target {
        Target::Zh => ("auto", "zh-CHS"),
        Target::En => ("zh-CHS", "en"),
    };
    let value = http
        .post(YOUDAO)
        .header(reqwest::header::USER_AGENT, BROWSER_UA)
        .form(&[("q", text), ("from", from), ("to", to)])
        .send()
        .await
        .map_err(|error| format!("有道翻译请求失败：{error}"))?
        .json::<Value>()
        .await
        .map_err(|error| format!("有道翻译响应解析失败：{error}"))?;

    // 新版返回 {"trans":["..."]} 或 {"translation":["..."]}，兼容两种字段。
    for key in ["trans", "translation"] {
        if let Some(rows) = value.get(key).and_then(Value::as_array) {
            let out: String = rows.iter().filter_map(|row| row.as_str()).collect();
            if !out.is_empty() {
                return Ok(out);
            }
        }
        if let Some(row) = value.get(key).and_then(Value::as_str) {
            if !row.is_empty() {
                return Ok(row.to_owned());
            }
        }
    }
    Err("有道翻译响应格式异常".to_owned())
}

fn clamp(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    text.chars().take(limit).collect()
}

#[cfg(test)]
mod tests {
    use super::translate;

    #[tokio::test]
    #[ignore]
    async fn google_live() {
        let http = reqwest::Client::new();
        let out = translate(
            &http,
            "google",
            "A lightweight rendering optimization mod that improves frame times.",
        )
        .await
        .expect("google 应当返回中文译文");
        assert!(out.chars().any(|c| ('一'..'鿿').contains(&c)), "{out}");
    }

    #[tokio::test]
    #[ignore]
    async fn mymemory_live() {
        let http = reqwest::Client::new();
        let out = translate(
            &http,
            "mymemory",
            "A lightweight rendering optimization mod.",
        )
        .await
        .expect("MyMemory 应当返回译文");
        assert!(!out.is_empty());
    }
}
