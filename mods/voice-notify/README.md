# voice-notify — Claude Code の音声通知

> **English summary**: voice-notify speaks Claude Code events aloud using VOICEVOX
> (turn finished, waiting for permission, subagent reports, errors). Long turns are summarized
> into one spoken sentence by Claude Haiku inside the mod (`$.model.complete`): no separate API key,
> nothing added to your conversation, but the call does use your plan or API key, and the reply text (the head and tail of a long one) is sent to Haiku.
> Runs on Windows; macOS and Linux are experimental (macOS tried once on a real machine; Linux covered by automated tests only). VOICEVOX and the Claude Code CLI 2.1.333 or later are required.
> Install: `/plugin install voice-notify --marketplace nextscape/ns-mods`, open a new session, then run `/voice-notify setup`.
> Voices: VOICEVOX:四国めたん, VOICEVOX:ずんだもん.

Claude Code のターン完了・許可待ち・サブエージェントの報告・エラーなどを、VOICEVOX の声で知らせます。
作業時間の長いターンは、応答を Claude Haiku で1文に要約して読み上げます。

- 要約は Claude Code の中で動く mod が行います。別の API キーは要りません。要約のやり取りは会話に入りません。
- 要約は利用者のプランまたは API キーを使い、応答の本文を Haiku に送ります。詳しくは[データと費用](#データと費用)を見てください。
- 鳴らす・黙るの判断（短いターンは完了だけ告げる、マイク使用中は黙る、など）は、すべてローカルで行います。

音声：VOICEVOX:四国めたん、VOICEVOX:ずんだもん（[クレジット表記](#クレジット表記)）

## 前提

| 項目 | 内容 |
|---|---|
| OS | Windows 10 / 11、macOS、Linux。**macOS・Linux は試験的な対応です**（macOS は 0.4.5 の導入・読み上げ・撤去を実機で一度確かめました。Linux は自動テストのみです） |
| 音声合成 | [VOICEVOX](https://voicevox.hiroshiba.jp/)。同梱の ENGINE を使います。GUI は起動しません |
| Claude Code | **CLI（ターミナル）だけ**。**2.1.333 以降**（それより前の版では mod が読み込まれません）。実際に使って確かめたのは、2.1.358（0.4.5、macOS）です。それより前の版の voice-notify は 2.1.292 で確かめました。デスクトップアプリの Code タブや VS Code 拡張では鳴りません（mod から外部コマンドを起動できるのが CLI だけのため） |
| 再生 | Windows は標準の機能（SoundPlayer）。macOS は `afplay`。Linux は `pw-play`・`paplay`・`aplay` のどれか |
| curl | 合成に使います。Windows 10 以降と macOS には標準で入っています |
| 権限 | 管理者権限は不要です。すべてユーザー領域に収まります |

## 導入

1. プラグインを入れて、新しいセッションを開く

   ```
   /plugin install voice-notify --marketplace nextscape/ns-mods
   ```

2. VOICEVOX を入れる

   | OS | 方法 |
   |---|---|
   | Windows | `winget install --id HiroshibaKazuyuki.VOICEVOX.CPU -e` |
   | macOS | [公式サイト](https://voicevox.hiroshiba.jp/)の dmg を入れ、アプリケーションフォルダに置く |
   | Linux | 公式サイトの tar.gz を展開する。3 の `/voice-notify setup` を一度実行すると `~/.claude/voice-notify/config.json` ができるので、その `enginePath` に `vv-engine/run` の絶対パスを書き、もう一度 `/voice-notify setup` を実行する |

   ENGINE がすでに `127.0.0.1:50021` で応答していれば、それを使います（Docker の `voicevox/voicevox_engine` など）。

3. 初期設定を行う

   ```
   /voice-notify setup
   ```

   | # | 内容 |
   |---|---|
   | 1 | ホーム（`~/.claude/voice-notify/`）の用意。`config.json` が無ければ空で作る。0.2.0 の残りを消す |
   | 2 | VOICEVOX の確認。見つからなければ、OS ごとの入れ方を案内して止まります |
   | 3 | VOICEVOX ENGINE の起動 |
   | 4 | ログオン時に ENGINE を起動する登録（Windows はタスク、macOS は launchd、Linux は systemd のユーザーサービス。ENGINE の場所が分からない（Docker など）ときは登録しない）。ミュート切替のホットキーの登録（Windows だけ。既定 `Ctrl+Alt+M`） |
   | 5 | 定型フレーズの生成（裏で実行。初回は数分。進み具合は `/voice-notify doctor` で確認） |

   音声通知は、setup を実行したセッションからすぐ有効です。

### 0.2.0 から移るとき

1. `/plugin update voice-notify` で最新の版にし、新しいセッションを開く（0.5.1 からは Claude Code 2.1.333 以降が要ります）。
2. `/voice-notify setup` を実行する（0.2.0 の状態ファイルを消し、Windows のタスクとホットキーを新しいスクリプトに向け直す）。
3. `/voice-notify doctor` で確かめる。定型フレーズの作り直しを案内されたら `/voice-notify setup force`（0.2.0 のフレーズには、鳴らし始めが欠けないための無音が入っていないため）。

コマンドの名前が変わりました（mod のコマンド名に `:` を使えないため）。

| 0.2.0 | 0.3.0 以降 |
|---|---|
| `/voice-notify:voice`・`on`・`off`・`status` | `/voice-notify`・`/voice-notify on`・`off`・`status` |
| `/voice-notify:setup` | `/voice-notify setup` |
| `/voice-notify:setup force` | `/voice-notify setup force` |
| `/voice-notify:setup doctor` | `/voice-notify doctor` |
| `/voice-notify:setup remove` | `/voice-notify remove` |

## 使い方

| コマンド | 動作 |
|---|---|
| `/voice-notify` | ミュートの切替 |
| `/voice-notify on` / `off` / `status` | 再開 / 停止 / 状態表示 |
| `Ctrl+Alt+M`（Windows だけ。どのウィンドウからでも） | ミュートの切替 |
| `/voice-notify doctor` | 診断（鳴らないときの切り分け）。何も変えません |
| `/voice-notify setup force` | 定型フレーズを作り直す（話者・話速・文言・読み替え・先頭の無音を変えたとき）。新しいものができるまでは、古いフレーズが鳴る |
| `/voice-notify remove` | ログオン時の起動とホットキーの撤去（ホームは残す） |

`/voice-notify` に知らない引数を付けたときは、何もせずに使い方を表示します。

マイクを使っているアプリがあると、自動で黙ります（Windows だけ。`mute.whenMicInUse`）。

## 何を読むか

| イベント | 読み上げ |
|---|---|
| ターン完了 | 定型フレーズ（完了・確認待ち・失敗を判定して選ぶ）＋応答の要約。作業が30秒以下のターンは定型フレーズだけ。そのうち道具を1度も使わない返事は、確認待ち・失敗・裏の作業が終わった知らせのほかは黙ります |
| サブエージェント完了 | 「〈説明〉が完了しました。〈報告の要約〉」を別の声で |
| 許可待ち | 「〈ツール名〉の許可待ちです。」（ツール名は `notification.toolLabels` で言い換え。Bash は「コマンド実行」。MCP のツールは「〈サーバー名〉の操作」） |
| 入力待ち・API エラー・タスク完了・利用枠の自動再開など | 定型フレーズ。タスク完了はターンの作業中には読みません（タスク一覧の項目を完了にするたびに届くため。作業の結果はターンの終わりに読みます） |

- サブエージェント・裏で動かしているコマンドや Monitor・一回きりの起床予約（ScheduleWakeup など）が残っているときのターン完了は、途中経過として扱い、「完了」とは言いません。`/loop` のような繰り返しの予約は数えません。
- 裏の作業を残したまま次の依頼を出すと、その作業はそれ以降は数えません（開発サーバーのように動かし続けるコマンドで、以後のターンがすべて途中経過にならないように）。その依頼のターンで新しく始めた裏の作業は数えます。通知や起床予約で始まったターンは、前から残っている作業も数えます。
- サブエージェントが動いている間の途中経過は、最終報告と声を分け、短く読みます。8秒以内に続いた途中経過は読みません（`subagent.debounceSeconds`）。
- 要約が使えないとき（無効、失敗、時間切れ）は、応答の本文から1文を選んで読みます。コードブロック・表・URL は読みません。
- 読む文は、ENGINE に渡す前に、`speech.readings` の語を読みに置き換え、日本語の文字と半角の文字の間の空白を詰めます（ENGINE は空白で間を置くので、「main に push 済み」が細切れになるため）。辞書の語は、書いた順に置き換えます。英数字で始まる・終わる語は、その側に英数字が続くときは置き換えません（`PREFIX` の中の `FIX`、`13件` の中の `3件`）。既定の語をやめるときは、読みを空文字 `""` にします。
- 漢字1文字の語の読み違い（「行」を「くだり」、「値」を「ね」、「空」を「そら」など）は、`speech.readings` では直せません（「実行」「値段」「空気」まで置き換わるため）。`speech.aloneReadings` の語は、単独で使われているときだけ置き換えます。単独とは、前が漢字でも数字でもなく（「実行」「3行」は置き換えない）、後ろが文の終わり・漢字でもひらがなでもない文字・助詞（は・を・の・に・が・で・と・も・や・へ・だ・か・まで・より・ごと・だけ・など・から・しか・さえ・すら・こそ・ほど・なら・ずつ・そのもの）のときです（「行う」「空いて」「値する」は置き換えない）。長い語を先に見ます。読みを語そのものにした語（既定の `戻り値`・`返り値`・`しきい値`）は、その中の短い語（`値`）を置き換えないための印です。複合語は、読み違える漢字だけをひらがなにすると、ENGINE が残りを正しく読みます（`先頭行`→`先頭ぎょう`）。
- 既定の `節`→`せつ` は、「思い当たる節がある」の「ふし」も「せつ」と読みます。困るときは `"節": ""` で止めてください。
- ENGINE が応答しないときは、黙らずに短い定型フレーズだけを鳴らします。
- 次の依頼を出すと、前のターンの読み上げと入力待ちのうち、まだ鳴り始めていない音声は取り消します。許可待ちは、拒否したとき、または許可したときに取り消します。鳴っている途中の音声は止めません。サブエージェントの報告は取り消しません。
- 入力待ちは、サブエージェントが動いている間と、メインが作業中の間は読みません。
- `/compact` の最中のターンと、利用者が中断したターンは読みません。

## 設定

設定は **`~/.claude/voice-notify/config.json`** を直接編集します。環境変数 `VOICE_NOTIFY_HOME` に**絶対パス**を指定すると、置き場所を変えられます。
プラグインを更新・アンインストールしても、このフォルダは消えません。
JSON を書き間違えると通知が止まります。`/voice-notify doctor` が「config.json を読めない」と知らせます。
`config.json` には、**既定から変えたいものだけ**を書きます（例: `{ "speedScale": 1.1, "mute": { "whenMicInUse": false } }`）。書いていないキーは既定値で動き、更新で既定値が良くなればそのまま届きます。既定値の一覧は、同じフォルダの `config.defaults.json` にあります（見るだけのファイルです。編集しても効かず、更新のたびに書き直されます）。0.5.0 以前が作った、既定値をすべて書いた `config.json` は、新しいセッションを開いたときに一度だけ、変えたものだけに書き直します。元のファイルは `config.json.before-0.5.1` に残します。オブジェクトはキーごとに重なり、配列と値は `config.json` のものが使われます。そのため、`phrases` の区分（`stop.brief` など）を消しても既定の文言に戻ります。黙らせたい区分は、空の配列（`[]`）にしてください。
値の種類が既定と違う（数値のところに文字列を書いたなど）ときや、範囲の外の数値（`speedScale` が 0 など）のときも通知が止まり、`/voice-notify setup` と `notify.log` が直すべきキーの名前を知らせます。

| 変えたいもの | キー |
|---|---|
| 話者・話速・抑揚・音量 | `speaker` / `speakerInterim` / `speedScale` / `pitchScale` / `intonationScale` / `volumeScale`（音量は既定 1。0.5 で半分。変えたら `/voice-notify setup force` でフレーズを作り直す） |
| 使える話者 | `speakers`（名前ごとに VOICEVOX の話者 `id`、表示名 `label`、クレジット `credit`） |
| 定型フレーズの文言 | `phrases`（変えたら `/voice-notify setup force`） |
| 要約をやめる | `speech.summarize` を `false` |
| 要約するイベント | `speech.summarizeEvents`（既定は `stop` と `agentstop`） |
| 要約の文体 | `speech.summaryPrompt` / `speech.interimPrompt`（行の配列。良い例・悪い例を並べると効く。`{maxChars}` は上限の文字数に置き換わる） |
| 要約の長さ・待ち時間 | `speech.summaryMaxChars` / `speech.interimMaxChars` / `speech.summaryTimeoutSec` |
| 要約しない短い応答 | `speech.summaryMinChars`（既定80文字。これより短い応答はそのまま読む） |
| 本文を読まない短いターン | `speech.briefMaxSeconds`（既定30秒） |
| 語の読み | `speech.readings`（辞書。英単語のほか、ENGINE が読み違える日本語の語も書ける。既定に `未達`→`みたつ`、`3件`→`さんけん`、`を行って`→`をおこなって` がある）・`speech.lowercaseMinLength`・`speech.keepUppercase`（定型フレーズの文言に当たる語を変えたら `/voice-notify setup force`） |
| 単独のときだけ読み違える語の読み | `speech.aloneReadings`（辞書。既定に `行`→`ぎょう`、`値`→`あたい`、`空`→`から`、`語`→`ご`、`節`→`せつ` と、`行数`→`ぎょう数`、`該当行`→`該当ぎょう` などがある。既定の語をやめるときは、読みを空文字 `""` にする） |
| マイク使用中に黙る | `mute.whenMicInUse`（Windows だけ） |
| サブエージェントの途中経過の間隔 | `subagent.debounceSeconds`（既定8秒） |
| 許可待ちで読むツール名 | `notification.toolLabels`（「待ち」で終わる言い換えは、そのまま「〜待ちです。」と読む） |
| 鳴らし始めの無音 | `playback.leadSilenceMs`（既定600。出力先がディスプレイの音声で頭が欠けるときに増やす。変えたら `/voice-notify setup force`） |
| ホットキー | `hotKey`（Windows だけ。既定 `CTRL+ALT+M`。変えたら `/voice-notify setup` をもう一度実行する） |
| VOICEVOX の場所 | `enginePath`（自動で見つからないときに ENGINE の `vv-engine/run`（Windows は `run.exe`）の絶対パスを書く） |
| ENGINE のポート | `enginePort`（既定 50021。変えたら `/voice-notify setup` をもう一度実行する） |
| 合成した音声のキャッシュ件数 | `cacheMaxFiles`（既定200） |

## データと費用

| 項目 | 内容 |
|---|---|
| 要約を作るとき | メインのターンは、作業が30秒を超え、応答が80文字以上のとき。サブエージェントの報告は、30文字以上のとき。手動ミュート中と `speech.summarize` が `false` のときは作りません |
| Haiku に送るもの | 応答の本文（4,000字を超える応答は冒頭3,000字と末尾1,000字）と、要約の指示文（`speech.summaryPrompt`、サブエージェントの報告では `speech.interimPrompt` も）。会話履歴やファイルは送りません |
| 費用 | mod のモデル呼び出しは、利用者のプランまたは API キーを使います（[公式ドキュメント](https://code.claude.com/docs/en/plugins/mods/api.md#call-a-model)）。1回あたり出力は最大300トークンです |
| 外に出ないもの | 音声合成は手元の VOICEVOX ENGINE（`127.0.0.1:50021`）で行い、ネットワークには出ません。マイク使用中の判定もローカルで行います |
| 手元に残るもの | `notify.log` に、読み上げた文と要約が残ります（約200KB を超えると古い行を捨てます。mod には追記の手段が無く読んで書き直すので、別のセッションとほぼ同時に書くと、まれに1行欠けます）。`cache/` に合成した音声が最大200件、`state/` にミュートや直前のフレーズなどの小さな記録が残ります |
| 消し方 | `~/.claude/voice-notify/` の `notify.log`、`cache/`、`state/` は消してかまいません。次の通知で作り直します（`state/` を消すと手動ミュートも解除されます） |

## 仕組み

```
Claude Code（CLI）
 └─ mod（hooks/register.ts が hook を登録する）
     ├─ turn.complete（メイン）        → 判定 → 定型フレーズを再生 → 要約（Haiku）か本文の1文 → VOICEVOX で合成 → 再生
     ├─ classic.Stop / tool.call        → 残っている裏の作業と、道具を使った回数（判定に使う）
     ├─ prompt.submit / turn.start      → ターンが利用者の依頼で始まったか、通知で始まったか（判定に使う）
     ├─ turn.complete（サブエージェント） → 「〈説明〉が完了しました。〈報告の要約〉」
     ├─ classic.PermissionRequest / Notification / TaskCompleted → 許可待ち・入力待ち・タスク完了など
     └─ /voice-notify                   → ミュート・導入・診断・撤去
```

- 何を読むかの判定は純粋関数（`hooks/decide.ts`・`text.ts` など）で行い、I/O はそれを呼ぶ側（`io.ts`・`engine.ts`・`speak.ts`・`events.ts`・`generate.ts`・`commands.ts`）が行います。hook は読み上げを待たずに返すので、ターンは遅れません。
- `/voice-notify` はターンの作業中でもすぐに効きます。作業中に `off` と打てば、そのターンの終わりの読み上げから黙ります。
- 要約は会話に入りません。`$.model.complete` は、履歴もツールも持たない単発の呼び出しです。定型フレーズを鳴らしている間に、要約と合成を進めます。
- 合成は、`audio_query` を HTTP で受け取り、`synthesis` は curl で WAV をファイルに落とします（mod の HTTP は文字列しか受け取れないため）。合成した音声は `cache/` に残し、同じ文はもう一度合成しません。合成した音声は `.part` の名前で書き、できあがってから正式な名前にするので、途中で切れた音声が残って鳴ることはありません。
- 再生は OS ごとの小さなスクリプト（`scripts/windows/play.ps1`・`scripts/posix/play.sh`）が行い、別のセッションの音と重ならないよう1つずつ鳴らします。
- マイク使用中の判定は、Windows のプライバシー設定の記録（レジストリの `CapabilityAccessManager\ConsentStore\microphone`）で行います。会議アプリに限らず、マイクを使っているアプリがあれば黙ります。
- ホットキーは、スタートメニューに置くショートカット（`voice-notify ミュート切替.lnk`）のショートカットキーです。常駐プロセスはありません。押すたびに PowerShell が起動するので、切り替わるまで1秒ほどかかります。ほかのアプリと同じキーだと、どちらかが効きません。
- Windows のタスクとホットキーは、setup がホームの `bin/` にコピーしたスクリプトを呼びます。プラグインを更新して場所が変わっても動きます。`doctor` は、`bin/` のスクリプトが今の版と違うときと、タスクが `bin/start-engine.ps1` を呼んでいない（またはそのファイルが無い）ときに、setup のやり直しを案内します。

## ファイルの置き場所

| 場所 | 中身 | 更新・撤去で |
|---|---|---|
| プラグイン | `hooks/`、`scripts/` | 置き換わる |
| ホーム（`~/.claude/voice-notify/`） | `config.json`、`config.defaults.json`、`phrases/`、`cache/`、`state/`、`notify.log`、`bin/` | 残る |
| Windows：スタートメニュー | `voice-notify ミュート切替.lnk`（ホットキー） | `remove` で消える |
| Windows：タスクスケジューラ | `VOICEVOX ENGINE (voice-notify)` | `remove` で消える |
| macOS | `~/Library/LaunchAgents/jp.nextscape.voice-notify.engine.plist` | `remove` で消える |
| Linux | `~/.config/systemd/user/voice-notify-engine.service` | `remove` で消える |

## 撤去

```
/voice-notify remove
/plugin uninstall voice-notify
```

- `remove` は、ログオン時の起動とホットキーを外します。ログオン時に起動した VOICEVOX ENGINE は、macOS・Linux では一緒に止まります。Windows では止まらないので、タスクマネージャーで `run.exe` を終了してください（次のログオンからは起動しません）。
- 設定・フレーズ・ログも消すときは、`~/.claude/voice-notify/` を削除してください。
- VOICEVOX 本体は残ります。Windows で不要なら `winget uninstall --id HiroshibaKazuyuki.VOICEVOX.CPU -e` で外します。

## 鳴らないとき

1. `/voice-notify doctor` を実行し、NG・注意の行に従う。
2. `~/.claude/voice-notify/notify.log` を見る。何が起きたか、なぜ黙ったか（「マイク使用中 (アプリ名)」など）、何を読んだかが残ります。
3. デスクトップアプリや VS Code で使っている場合は鳴りません（CLI だけの対応です）。
4. Windows で音が出ない場合は、既定の出力先（タスクバーのスピーカーアイコン）が聞いている機器になっているかを確かめる。
5. Linux で「再生コマンドが見つからない」と出る場合は、`pw-play`（PipeWire）・`paplay`（PulseAudio）・`aplay`（ALSA）のどれかを入れる。

## 開発

```
claude plugin test     mods/voice-notify          # tests/*.test.ts
claude plugin validate mods/voice-notify          # ロード時の検査
claude plugin validate --strict mods/voice-notify # 型の検査も含めて、警告を失敗にする（CI と同じ）
pwsh mods/voice-notify/tests/windows/test-install.ps1    # Windows のタスクの登録と診断（使い捨ての名前のタスクで試す）
pwsh mods/voice-notify/tests/windows/test-scripts.ps1    # Windows の ENGINE の起動とホットキー（代役の ENGINE で試す）
```

- ファイル構成：`$` に触れない純粋関数（`config`・`decide`・`text`・`phrases`・`voicevox`・`os`・`player`・`setup`・`autostart`・`store`・`gate`）は直接テストします。`$` を使う側（`io`・`engine`・`speak`・`events`・`generate`・`commands`）は、`tests/world.ts` の偽環境でイベントやコマンドを起こしてテストします。
- `$.fs.rename`・`remove` は Claude Code 2.1.333 から、`tool.run` は 2.1.326 から使えます。そのため最低の版を 2.1.333 にしています（`plugin.json` の `engines` と CI の `oldest` も合わせる）。
- `.ps1` は **UTF-8（BOM 付き）** で保存してください。BOM が無いと、Windows PowerShell 5.1 が誤読します。
- 環境変数 `VOICE_NOTIFY_SUPPRESS=1` で通知をすべて止められます。

変更履歴は [CHANGELOG.md](CHANGELOG.md) を見てください。

## クレジット表記

本プラグインが生成する音声は **VOICEVOX** を使用しています。
生成した音声を含む成果物を公開・配布する場合は、使用した話者に応じて以下のクレジット表記が必要です。

| 話者 | クレジット表記 |
|---|---|
| ずんだもん | `VOICEVOX:ずんだもん` |
| 四国めたん | `VOICEVOX:四国めたん` |

- 商用・非商用いずれも利用可能です（クレジット表記が条件）。
- 音源利用規約: https://zunko.jp/con_ongen_kiyaku.html
- VOICEVOX ソフトウェア利用規約: https://voicevox.hiroshiba.jp/term/

`/voice-notify status` と `/voice-notify doctor` も、使っている話者のクレジット（`speakers.*.credit`）を表示します。話者を足すときは `credit` も書いてください（無いと `VOICEVOX` とだけ表示します）。

生成した音声を動画などに使って公開する場合は、その説明欄などに上記のクレジットを書いてください。

## ライセンス

MIT（リポジトリの [LICENSE](../../LICENSE)）
