# Temp Manage Android 修正報告

全46 ID のうち Android で修正27、保留4、変更不要15。複数資料が同じ症状に付けた ID はそれぞれ数えた。QA-01・03 は実装修正、GAP-015・016 はその実機再検証を指す。

実装ファイルは主に `android/app/src/main/java/dev/roomclimate/`、テストは `android/app/src/test/java/dev/roomclimate/` 配下。表の回帰試験は主に `AndroidRegressionTest.kt`、画面構成の静的検査は `AndroidSurfaceTest.kt` にある。契約は [Backend からの連絡](fix-contract-changes.md) に従い、Android の型を再生成した。

| finding ID | 対応 | 変更 file | 追加テスト |
|---|---|---|---|
| A-04 | 修正。取得時刻と測定時刻を分離。測定時刻がなければ不明と表示 | ui/HomeAndHistory.kt、TrendScreen.kt、DiagnosticsScreen.kt、HomePresentation.kt | sourceAndFetchIndependentlyExpireWeather で測定時刻の有無も検査 |
| A-05 | 修正。外気に推定と元データの時刻を付け、取得・元時刻のどちらかが60分以上古ければ現在値を隠す | ui/HomeAndHistory.kt、HomePresentation.kt | sourceAndFetchIndependentlyExpireWeather |
| C-01 | 修正。Room 内で同一起動中の観測順を判定し、離脱以前の在宅観測を除外して採番・保存 | presence/PresenceController.kt、PresenceRules.kt | lateDwellOrFreshLocationCannotSupersedeOfflineExit、既存の snapshot 試験 |
| C-02 | 修正。取消は独立した expedited work で通常配送の再試行待ちを避ける | sync/ClimateWork.kt | 上記試験で別の unique work 名を検査。OS の実行順は未測定 |
| C-04 | 修正。同一 FID の再登録でも世代を更新し、同一 epoch の ACK 後に同期済みとする | data/LocalStore.kt、ClimateRepository.kt、sync/ClimateWork.kt、notifications/ClimateMessagingService.kt | sameDestinationGetsAnotherRegistrationGeneration |
| C-05 | 修正。data 通知を共通処理し、期限・権限・チャンネル・業務 ID を確認。表示記録と報告待ちを同一トランザクションで保存 | notifications/ClimateMessagingService.kt、data/LocalStore.kt | onlyLiveAwayNotificationsOpenAnEpisode、表示報告試験。背景・ロック中は未実測 |
| C-06 / GAP-013 | 修正。履歴と別に期間を最大20ページ走査。未完了なら件数に「一部」を付ける | data/ClimateApi.kt、ClimateRepository.kt、ui/TrendScreen.kt、ClimateViewModel.kt | weekReadsCommandsBeyondFirstFiftyAndFlagsTruncation で7日・51件・循環カーソル |
| C-07 / GAP-017 | 修正。名前付き Switch は行単位で操作。OS 権限は許可状態と遷移矢印で表示 | ui/SettingsAndSetup.kt | oneNamedSwitchAndSeparateOsNavigation、設定 Preview |
| GAP-002 | 修正。MapLibre 13.8.0 と OpenFreeMap Liberty。タップ・ドラッグ、実距離の内外円、半径変更、帰属、再試行。現在地ボタンはカメラのみ。保存先は端末の noBackup | ui/HomeMap.kt、SettingsAndSetup.kt、ClimateViewModel.kt、app/build.gradle.kts、gradle/libs.versions.toml、app/gradle.lockfile、assets/licenses.txt | geodesicRingTracksRadiusAtDifferentLatitudes で3緯度・3半径、noCoordinateFieldsAndMapRetainsCreditsAndRetry |
| GAP-003 / QA-02 | 修正。テスト専用の題名・本文、空の外出 ID は無効。タップで診断へ | notifications/ClimateMessagingService.kt、MainActivity.kt、ui/ClimateViewModel.kt、HomePresentation.kt | onlyLiveAwayNotificationsOpenAnEpisode |
| GAP-004 / QA-04 | 修正。「自宅が未設定」から地図へ。設定済みで権限不足のときだけ権限画面へ | ui/HomePresentation.kt、HomeAndHistory.kt、ClimateRoot.kt | UiPresentationTest.missingHomeIsIndependentOfPermission、Missing Preview |
| GAP-005 / QA-05 | 修正。notify 後の報告を Room に保存し、WorkManager から認証付きで配送。履歴では ACK とタップを分離 | notifications/ClimateMessagingService.kt、sync/ClimateWork.kt、data/LocalStore.kt、ClimateApi.kt、ClimateRepository.kt、ContractDtos.kt、ui/HomeAndHistory.kt | displayedReceiptIsAuthenticatedAndOnlyUpdatesMatchingHistory、ContractFixtureTest、UiPresentationTest |
| GAP-006 / QA-06 | 修正。気象用の位置は専用画面で同意後に小数2桁で送信。解除時は null、通常の保存時はキー省略 | ui/SettingsAndSetup.kt、ClimateViewModel.kt、data/ClimateApi.kt、ClimateRepository.kt、ContractDtos.kt、tools/generate_dtos.py | weatherRequiresConsentAndNeverSendsExactHome、settings-weather-location fixture |
| GAP-009 | 修正。履歴詳細で decisionId を照合し、判断時の室温・快適帯・取得後経過・実行可否と見送り理由を表示。未取得なら続きの読込が可能 | ui/HomeAndHistory.kt、HomePresentation.kt、data/ContractDtos.kt | detailsUseLinkedDecisionAndCancellationOverridesProposal |
| GAP-010 | 修正。通知から最新状態と1時間の推移を取得。対象の外出 ID と開始時刻を確認し、古い通知には停止操作を出さない | ui/ClimateViewModel.kt、HomeAndHistory.kt、HomePresentation.kt、data/ClimateRepository.kt、ContractDtos.kt | staleTapCannotUseAnotherEpisodesStart、AwayDetail Preview |
| GAP-011 | 修正。export はページ間に1.05秒待ち、429 は同じカーソルで1回再試行。書込完了後に成功表示 | data/ClimateApi.kt、ui/ClimateViewModel.kt | exportResumesSameCursorAfterRateLimitAndProducesValidJson で1001件と JSON 再読込 |
| GAP-012 | 修正。判断元、各サービスの状態・試行、判断回数、入出力を区別。FID は末尾4文字。コピー対象はサーバーの status のみ | ui/DiagnosticsScreen.kt、data/ContractDtos.kt | sameDestinationGetsAnotherRegistrationGeneration、Diagnostics Preview |
| GAP-020 | 修正。タブ、操作、地図ピン、通知に公式 Material Symbols Rounded を使用。設定は settings | ui/Glyphs.kt、ClimateRoot.kt、res/drawable、THIRD_PARTY_ICONS.md | roundedResourcesAndAdaptiveLauncher、4タブ Preview |
| GAP-021 | 修正。外出詳細・診断・初回設定の操作行を下部固定。進捗を4分割し右上に段階を表示 | ui/SettingsAndSetup.kt、ClimateRoot.kt、HomeAndHistory.kt、DiagnosticsScreen.kt、debug の CarbonPreviews.kt | setupUsesProductionComponentsAndSegmentedProgress、各画面 Preview |
| QA-01 | 修正。パスワード用 IME と常時マスクを指定。読み上げは項目名とパスワード属性だけにし、入力値は画面再生成時に復元しない | ui/SettingsAndSetup.kt | secretIsMaskedAndNotSavedAcrossRecreation |
| QA-03 | 修正。トークン入力中だけ Activity の FLAG_SECURE を設定し、画面破棄時に解除 | ui/SettingsAndSetup.kt | secretIsMaskedAndNotSavedAcrossRecreation |
| GAP-001 | 保留。同一署名 APK と配備版での実地・一晩・通知・障害試験が必要。外部 API とデプロイは禁止 | — | D01–D18 の再受入は未実施 |
| GAP-014 | 保留。本番部品で Preview を32画面に拡充。OS 通知トレイ、実地図、TalkBack、実機の表示領域は Preview では確認できない | debug の CarbonPreviews.kt、ui/SettingsAndSetup.kt | 初回4段階、編集、通常ダーク、就寝ライト、小幅、大字。地図は再試行状態のみ |
| GAP-015 / GAP-016 | 保留。実機のダミー入力・貼付後のアクセシビリティツリーと、入力画面を離れた後の撮影可否は未確認 | QA-01・03 と同じ | 静的検査のみ。署名 APK による D01・D09・D16 は未実施 |
| A-06 / C-03 | 不要。age の再計算は維持し、重複 ACK の判定は Backend が修正 | Android は試験のみ | duplicatePresenceAckDoesNotReapplyHome、presence-lost-ack-retry fixture |
| A-01 / A-02 / A-03 / B-01 / B-02 / B-03 / B-04 | 不要。制御、評価、配送予約、DB 保持は Backend 担当 | — | [Backend 報告](fix-report-backend.md) |
| GAP-007 / GAP-008 / GAP-018 / GAP-019 | 不要。制御・学習・運用計測・費用精算は Android 担当外 | — | Backend 報告参照 |
| QA-07 / GAP-022 | 不要。adb 入力前後の IME 切替と復元は QA 手順 | — | — |

## 表示の変更

| 画面 | 削除・短縮した表示 | 残した情報 |
|---|---|---|
| 共通 | 旧アプリ名、処理や通知が未確認という長い受付文、常設の通信説明 | app_name の Temp Manage、受付済み、反映済み、結果未確認、オフライン時刻 |
| 初回設定・接続 | 座標欄、段階の本文表示、重複する保存操作 | 接続結果、位置・通知の許可、背景位置の開示、就寝延長の条件、観測のみで開始 |
| ホーム | 操作不能の重複説明、未設定時の過去の在宅根拠 | 取得と測定、外気推定、在宅確認・許可期限、運転状態は不明、停止と一時停止 |
| 推移 | 内部の集計説明 | 別軸、欠測、快適帯、操作マーカー、件数の一部表示、測定時刻 |
| 履歴 | 固定の API 制限文、見送りの重複バッジ、送信経路の説明 | 手動・自動、送信結果、表示済みと表示未確認、判断理由と詳細 |
| 設定 | 就寝延長の副文、モードの常設説明、OS 通知許可を表すスイッチ | グループ別の項目と現在値、個別画面、自動開始とトークン変更の確認、気象位置の送信同意 |
| 外出詳細・朝の記録 | 停止後の説明段落、通信復旧時の送信説明 | 外出開始とグラフ期間、自動停止なし、運転状態は不明、端末に保存 |
| 診断 | 理由の長文列挙、FID 全文、重複する通知テスト | 直近の理由コード、判断元、試行と使用量、識別子末尾。通知テストは通知設定へ移動 |

ランチャーは単色 #0E6668、白の thermostat を108dpのうち中央66dpに配置し、モノクロも同じ素材を使用した。変更は AndroidManifest.xml、res/mipmap-anydpi-v26・v33、res/drawable、res/values/colors.xml。出典は [THIRD_PARTY_ICONS.md](../android/THIRD_PARTY_ICONS.md)。アプリ名・短文は res/values/strings.xml に集約し、tools/import_copy.py で再取込時に保持する。CarbonCopyTest でキーと書式引数、必須表示を検査した。

## 検証

作業ディレクトリは `android/`。Gradle と Preview は `ORG_GRADLE_PROJECT_withoutFirebase=true` で実行し、google-services.json の処理と FCM の初期化を無効化した。通常のビルド設定は維持した。実際の通知や地図 API は呼び出していない。修正前の失敗を実行で確認したのは表中の6件で、他の追加試験は修正後に実行した。通知の「表示済み」は権限・チャンネルを確認して Android の notify を呼び、サーバーが報告を受理したことを示す。利用者が読んだことは判定しない。

| コマンド | 終了 | 結果 |
|---|---:|---|
| `curl -fsSL` で Google 公式 vector とライセンス、MapLibre ライセンスを取得 | 0 | アイコンのパスは変更せず、色指定用の tint 属性だけ削除 |
| `./gradlew --offline :app:testDebugUnitTest` | 1 | 初回はビルド出力の競合で中断。以後は直列で実行 |
| `./gradlew --write-locks :app:assembleDebug :app:assembleRelease` | 0 | MapLibre 依存解決 |
| `./gradlew -Pkotlin.compiler.execution.strategy=in-process --write-locks :app:testDebugUnitTest --tests '*AndroidSurfaceTest' --tests '*UiPresentationTest'` | 1 | 修正前21件中6件失敗。自宅表示、座標欄、アイコン、トークン、Switch、初回設定 |
| `python3 tools/generate_dtos.py` | 0 | Backend が更新した schemas から生成。Android レーンで contracts の編集なし |
| `./gradlew --offline -Pkotlin.compiler.execution.strategy=in-process :app:compileReleaseKotlin` | 0 | Kotlin コンパイル |
| `./gradlew --write-locks -Pkotlin.compiler.execution.strategy=in-process :app:testDebugUnitTest :app:lintDebug :app:assembleRelease` | 1 | 地図の drawable 取得で Lint エラー。LocalResources に修正 |
| 同上に `--offline` を追加 | 1 | Gradle daemon が終了 |
| 同上に `--offline --no-daemon` を追加 | 0 | テスト・Lint を含むロック更新完了 |
| `./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleRelease` | 0 | 最終52件成功、失敗・スキップ0。Lint 0エラー、73警告。未署名 APK を生成 |
| `~/Android/Sdk/cmdline-tools/latest/bin/android preview render '?:app' --output="$PWD/build/fix-preview" <32件の --fqn> -- -PwithoutFirebase=true -Pkotlin.compiler.execution.strategy=in-process` | 0 | 2回とも32枚。初回は修正箇所確認、最終は再描画 |
| `unzip -l app/build/outputs/apk/release/app-release-unsigned.apk`、`unzip -p <MapLibre AAR> proguard.txt` | 0 | arm64-v8a、armeabi-v7a、x86、x86_64 に libmaplibre.so。AAR に JNI と GeoJSON 用の保持規則あり |
| `./gradlew --offline --no-daemon -Pkotlin.compiler.execution.strategy=in-process -I build/verify-r8.gradle :app:minifyReleaseWithR8` | 0 | 一時 init script で縮小を有効にした。seeds.txt に MapLibre、NativeMapView、GeoJsonSource が残ることを確認。縮小後の実機起動は未確認 |
| `git diff --check -- .`、Python で ID と試験結果を集計 | 0 | 表の46 ID に重複・欠落なし |

Release の既定は `isMinifyEnabled=false`。検証した未署名 APK の SHA256 は `4d05d43cff326289d73d5813457bd11425ec2550521f024bfc9f31b6dc28c504`。Lint 警告の内訳は未使用リソース49、バージョン関連21、KTX 推奨1、v26 ディレクトリと同ディレクトリの monochrome 未指定で2。Android 13 以上用の v33 には monochrome を指定した。

[Preview PNG](../android/build/fix-preview/dev/roomclimate/ui/CarbonPreviewsKt/) と [Carbon モック](ui-carbon/mock.html) および既存のモック画像を照合。主数値と補助数値、青緑の選択表示、別軸と欠測、下部操作行を確認した。自宅未設定時の古い在宅根拠と、自動操作が有効なときの開始ボタンを削除して再描画した。大字・小幅では下の履歴へスクロールが必要。アイコン、設定の階層、取得・測定・推定の表示は今回の指定を優先した。
