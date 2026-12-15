# 配備前の構成チェック

リポジトリ直下で `node scripts/doctor.mjs` または `pnpm doctor` を実行する。Node.js から両 Worker の `cloudflare.config.ts` を読み込み、`cf --version` と次の設定を確認する。

| チェック | 確認する内容 |
|---|---|
| `node` / `cf` | 実行中の Node.js と cf CLI のバージョン。Node.js の版に合否判定はない。 |
| Worker 名 | 同じ環境の Climate と Gateway が別名で、各 Worker の staging と production も別名。 |
| `GATEWAY` / `HOME` | Climate が同じ環境の Gateway と自身の Home を参照し、Home が SQLite を使う。 |
| Gateway の公開設定 | workers.dev とプレビュー URL が無効で、ドメインとトリガーがない。 |
| `actuation` | 両 Worker とも staging は `fake`、production は `live`。 |
| Cron | Climate は staging ではトリガーなし、production では毎分のスケジュール1件だけ。 |
| `secrets` | 設定で宣言した秘密値の名前を Worker 別に列挙する。登録状況と値は未確認。 |

終了コード 0 なら構成検査と CLI のバージョン取得に成功。JSON の `externalApis` と `deployment` は常に `NOT_RUN`、`secrets` は `NOT_READ_OR_SET`。外部 API の疎通、配備先の実状態、モデルの利用可否は未確認。

## 失敗時の対処

- `cf: UNAVAILABLE` で終了コード 1 の場合は、同じシェルで `cf --version` を確認する。プロジェクトの依存関係にある CLI を使う場合は `pnpm doctor` で再実行する。
- `.ts` の読み込みや `cf/config` の解決に失敗したら、TypeScript を直接読み込める Node.js と、ルートの `package.json` にある `cf` のインストール状況を確認する。
- `AssertionError` なら、失敗した検査と `workers/climate/cloudflare.config.ts`、`workers/switchbot-gateway/cloudflare.config.ts` の該当設定を照合する。両環境を毎回検査するため、配備予定のない環境の不一致でも停止する。修正後に再実行してから[配備手順](runbook.md)へ進む。
