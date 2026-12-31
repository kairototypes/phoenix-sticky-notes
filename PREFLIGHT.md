# Phoenix 公開前検査

`npm run preflight`を公開前に1回実行します。型、警告0の公式Lint、ビルドの再現性、単体、隔離Obsidian通常/旧設定/PCモバイル模擬、版・LICENSE・README・manifest・package lock・versions.json・配布3点、既知API開示をfail closedで検査します。予定タグはmanifest/packageの版そのものです。公開、push、タグ作成は実行しません。

既知の要開示事項は、利用者操作時のclipboard書込み2経路と、モバイルのVault別ホスト保存APIおよびPC既存キーでdraftを端末のObsidian profile `localStorage`へ平文で保存する処理です。通信、telemetry、危険なeval/HTML、shell/プロセスAPIの新規混入、またはclipboard/localStorageのファイル・件数差分は停止します。実機試験はfixtureの複製と一時profileだけを使い、実Vault、Dropbox、NAS、管理PC、物理ディスプレイ変更は対象外です。dist未生成の公開cloneでも構成検査は可能で、distが既にある場合は3点の完全一致を要求します。

## 公開前検査条件（MOB-060D / 0.6.0公開版）

0.6.0のmanifestは管理者承認のGitHub公開版でisDesktopOnly=false。既存0.5.2と旧タグは変更しません。PC上のObsidian公式モバイル模擬はAndroid/iOS/iPadOS実機ではありません。次の項目は自動検査の成功とは独立した原則の公開条件です。0.6.0に限り管理者は物理端末・実同期・最低対応版実物等の未検証を明記した例外のGitHub公開を承認しました。未検証項目は合格に置き換えず、既知のDone可視不具合はR2で修正し、同条件の実AndroidエミュレータとPC回帰に合格してから公開します。本人承認MOB-060D-R1によりPC最低版1.7.2は据置、モバイルのみ1.8.7以上＋Vault別API両方に限定します。

- [ ] Android・iPhoneの各実機、iPadの広幅／分割表示で隔離テストVaultを用い、MOB-060D第6節の手順を完了。OS、機器、Obsidian版、ビルド、言語、操作、期待値、結果、画像・ログを残す。
- [ ] 画面ロック／アプリ切替／強制停止、日本語IME、OS戻るジェスチャー、物理回転、キーボード、スクリーンリーダー、容量不足、別Vault、同名再作成・競合の取消を各実端末で確認。
- [ ] 隔離した実際の同期サービスでスマホ作成→PC更新・移動→スマホ復帰を確認。未同期の同時編集は完全検出を保証しない。
- [ ] 本人承認R1のモバイル条件（1.8.7以上＋公開Vault別API両方）を確認。旧版または関数欠落時は更新案内のみで起動拒否し、付箋・設定・退避の読み書きを行わない。1.7.2モバイルは対応外。PC最低1.7.2とモバイル最低1.8.7そのものの実物は未試験なら明記し、試験した版・合格条件と区別する。
- [ ] データ消失、Vault混入、未確認上書き、PC既存機能の退行がないことを確認し、本人が個別に正式公開を承認。

## 自動判定不可: 人間チェック（0.6.0公開版・個別記録）

- [ ] 公式の最新ガイドラインとdeveloper policiesに照らして説明文、画像、宣伝、AI利用、権利、対応窓口に未開示差分がない。
- [ ] clipboard/localStorageの扱い、外部通信なし、plain-text draftの制限を自分の言葉で再確認した。
- [ ] 最小Obsidian PC 1.7.2／モバイル1.8.7＋Vault別API、対象外の物理/遠隔環境、別言語README、配布3ファイルのUXを公開直前に確認した。
- [ ] 予定タグ、GitHub Release assets、manifest版、versions.jsonの対応を公開直前のクリーン状態で目視確認した。
- [ ] READMEの四strategy説明・selector・一括色付けの全登録先・手動色上書き警告・取消/競合/部分失敗・実際の動作、破壊操作・削除確認・復旧挙動に不一致がない。

自動化はlint・静的比較・隔離試験の補助であり、上記の人間判断を合格扱いにしません。限界や未確認点を公開判断者へそのまま引き継ぎます。

## 公式参照

1. https://docs.obsidian.md/plugins/releasing/guidelines
2. https://docs.obsidian.md/community-directory/developer-policies
3. https://docs.obsidian.md/plugins/releasing/submit-plugin
4. https://github.com/obsidianmd/eslint-plugin
5. https://raw.githubusercontent.com/obsidianmd/eslint-plugin/master/docs/configuration.md
6. https://docs.obsidian.md/Plugins/Getting%20started/Mobile%20development
7. https://docs.obsidian.md/Reference/TypeScript%20API/App
8. https://obsidian.md/help/mobile

9. https://docs.obsidian.md/community-directory/submission-requirements-for-plugins

### 0.6.0の公開判断（管理者承認、未検証と合格を区別）

権利・開示の確認および未検証事項を明記したGitHub正式公開について、管理者の明示承認あり。未実施の物理端末、実同期、正確なPC1.7.2／モバイル1.8.7実物等の自動・人間チェックを未実施のまま保持。独立した全コード人間レビューは未確認。本例外は既知不具合に適用しない。コミュニティディレクトリへの新規申請や審査通過の主張は行わない。
