# Phoenix 公開前検査

`npm run preflight`を公開前に1回実行します。型、警告0の公式Lint、ビルドの再現性、単体、隔離Obsidian通常/旧設定、版・LICENSE・README・manifest・package lock・versions.json・配布3点、既知API開示をfail closedで検査します。予定タグはmanifest/packageの版そのものです。公開、push、タグ作成は実行しません。

既知の要開示事項は、利用者操作時のclipboard書込み2経路と、draftを端末のObsidian profile `localStorage`へ平文で保存する処理です。通信、telemetry、危険なeval/HTML、shell/プロセスAPIの新規混入、またはclipboard/localStorageのファイル・件数差分は停止します。実機試験はfixtureの複製と一時profileだけを使い、実Vault、Dropbox、NAS、管理PC、物理ディスプレイ変更は対象外です。dist未生成の公開cloneでも構成検査は可能で、distが既にある場合は3点の完全一致を要求します。

## 自動判定不可: 人間チェック（0.5.1候補・未確認）

- [ ] 公式の最新ガイドラインとdeveloper policiesに照らして説明文、画像、宣伝、AI利用、権利、対応窓口に未開示差分がない。
- [ ] clipboard/localStorageの扱い、外部通信なし、plain-text draftの制限を自分の言葉で再確認した。
- [ ] 最小Obsidian 1.7.2、対象外の物理/遠隔環境、別言語README、配布3ファイルのUXを公開直前に確認した。
- [ ] 予定タグ、GitHub Release assets、manifest版、versions.jsonの対応を公開直前のクリーン状態で目視確認した。
- [ ] READMEの四strategy説明・selector・一括色付けの全登録先・手動色上書き警告・取消/競合/部分失敗・実際の動作、破壊操作・削除確認・復旧挙動に不一致がない。

自動化はlint・静的比較・隔離試験の補助であり、上記の人間判断を合格扱いにしません。限界や未確認点を公開判断者へそのまま引き継ぎます。

## 公式参照

1. https://docs.obsidian.md/plugins/releasing/guidelines
2. https://docs.obsidian.md/community-directory/developer-policies
3. https://docs.obsidian.md/plugins/releasing/submit-plugin
4. https://github.com/obsidianmd/eslint-plugin
5. https://raw.githubusercontent.com/obsidianmd/eslint-plugin/master/docs/configuration.md
