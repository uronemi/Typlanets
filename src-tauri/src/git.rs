//! システムの `git` CLI を呼ぶ（ssh-agent / credential helper をそのまま使えるように）。
//! 引数は配列で渡し、シェルは介さない。認証の入力待ちで固まらないよう端末プロンプトは無効にする。
use serde::Serialize;
use std::path::Path;
use std::process::{Command, Output};

#[derive(Debug, Serialize, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// `git` が使え、`root` がリポジトリ内なら true
    pub is_repo: bool,
    pub branch: String,
    /// upstream との差（なければ 0）
    pub ahead: u32,
    pub behind: u32,
    pub files: Vec<GitFile>,
}

#[derive(Debug, Serialize, PartialEq)]
pub struct GitFile {
    pub path: String,
    /// 2 文字の porcelain ステータス（例: ` M`, `??`, `A `）
    pub status: String,
}

fn run(root: &str, args: &[&str]) -> Result<Output, String> {
    Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("LC_ALL", "C")
        .output()
        .map_err(|e| format!("git を実行できませんでした: {e}"))
}

fn run_ok(root: &str, args: &[&str]) -> Result<String, String> {
    let out = run(root, args)?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let msg = if err.trim().is_empty() { String::from_utf8_lossy(&out.stdout) } else { err };
        Err(msg.trim().to_string())
    }
}

/// `git status --porcelain=v1 -b` の出力を解釈する
pub fn parse_status(text: &str) -> GitStatus {
    let mut status = GitStatus { is_repo: true, ..Default::default() };
    for line in text.lines() {
        if let Some(head) = line.strip_prefix("## ") {
            // 例: `main...origin/main [ahead 1, behind 2]` / `No commits yet on main` / `HEAD (no branch)`
            let (name, rest) = head.split_once(" [").map_or((head, ""), |(a, b)| (a, b.trim_end_matches(']')));
            status.branch = name
                .strip_prefix("No commits yet on ")
                .unwrap_or(name)
                .split("...")
                .next()
                .unwrap_or("")
                .to_string();
            for part in rest.split(", ") {
                if let Some(n) = part.strip_prefix("ahead ") {
                    status.ahead = n.parse().unwrap_or(0);
                } else if let Some(n) = part.strip_prefix("behind ") {
                    status.behind = n.parse().unwrap_or(0);
                }
            }
        } else if line.len() > 3 {
            let (code, path) = line.split_at(3);
            // リネームは `旧 -> 新`。新しい側を使う
            let path = path.rsplit(" -> ").next().unwrap_or(path).trim_matches('"');
            status.files.push(GitFile { path: path.to_string(), status: code[..2].to_string() });
        }
    }
    status
}

#[tauri::command]
pub async fn git_status(root: String) -> Result<GitStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !Path::new(&root).is_dir() {
            return Ok(GitStatus::default());
        }
        // git が無い・リポジトリでない場合は「使えない」として扱う（エラーにはしない）
        match run(&root, &["status", "--porcelain=v1", "-b", "-uall"]) {
            Ok(out) if out.status.success() => Ok(parse_status(&String::from_utf8_lossy(&out.stdout))),
            _ => Ok(GitStatus::default()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_init(root: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || run_ok(&root, &["init"]).map(|_| ())).await.map_err(|e| e.to_string())?
}

/// すべての変更をステージして、コミットする
#[tauri::command]
pub async fn git_commit(root: String, message: String) -> Result<(), String> {
    if message.trim().is_empty() {
        return Err("コミットメッセージを入力してください".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        run_ok(&root, &["add", "-A"])?;
        run_ok(&root, &["commit", "-m", &message]).map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 作業ツリーとの差分（未追跡ファイルは中身をそのまま見せる）
#[tauri::command]
pub async fn git_diff(root: String, path: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        // 先頭が `-` のパスがオプションと解釈されないよう `--` で区切る
        let tracked = run_ok(&root, &["diff", "HEAD", "--", &path]).unwrap_or_default();
        if !tracked.is_empty() {
            return Ok(tracked);
        }
        let untracked = run(&root, &["diff", "--no-index", "--", "/dev/null", &path])?;
        Ok(String::from_utf8_lossy(&untracked.stdout).into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_pull(root: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || run_ok(&root, &["pull", "--ff-only"])).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_push(root: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let out = run(&root, &["push"])?;
        // push の進捗は stderr に出る
        let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
        if out.status.success() { Ok(text.trim().to_string()) } else { Err(text.trim().to_string()) }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_branch_and_files() {
        let s = parse_status("## main...origin/main [ahead 2, behind 1]\n M a.typ\n?? img/b.png\nR  old.typ -> new.typ\n");
        assert_eq!((s.branch.as_str(), s.ahead, s.behind), ("main", 2, 1));
        assert_eq!(
            s.files.iter().map(|f| (f.path.as_str(), f.status.as_str())).collect::<Vec<_>>(),
            vec![("a.typ", " M"), ("img/b.png", "??"), ("new.typ", "R ")]
        );
    }

    #[test]
    fn parses_fresh_repo_branch() {
        assert_eq!(parse_status("## No commits yet on main\n?? a.typ\n").branch, "main");
    }

    fn has_git() -> bool {
        Command::new("git").arg("--version").output().map(|o| o.status.success()).unwrap_or(false)
    }

    #[test]
    fn init_commit_and_status_roundtrip() {
        if !has_git() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        run_ok(root, &["init", "-q"]).unwrap();
        run_ok(root, &["config", "user.email", "t@example.com"]).unwrap();
        run_ok(root, &["config", "user.name", "t"]).unwrap();
        std::fs::write(dir.path().join("main.typ"), "あ").unwrap();

        let before = parse_status(&run_ok(root, &["status", "--porcelain=v1", "-b", "-uall"]).unwrap());
        assert_eq!(before.files.len(), 1);

        run_ok(root, &["add", "-A"]).unwrap();
        run_ok(root, &["commit", "-q", "-m", "初回"]).unwrap();
        let after = parse_status(&run_ok(root, &["status", "--porcelain=v1", "-b", "-uall"]).unwrap());
        assert!(after.files.is_empty());
    }

    #[test]
    fn leading_dash_path_is_not_an_option() {
        if !has_git() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_str().unwrap();
        run_ok(root, &["init", "-q"]).unwrap();
        // `--` で区切るため、オプションとして解釈されずにエラーにならない
        assert!(run(root, &["diff", "HEAD", "--", "--output=/tmp/x"]).is_ok());
    }
}
