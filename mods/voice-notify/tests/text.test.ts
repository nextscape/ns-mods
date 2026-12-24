import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_CONFIG } from '../hooks/config'
import { cleanSummary, clearSpeech, closeGaps, convertAlone, convertReading, pickSentence, speechText, stopCase } from '../hooks/text'

// The shipped readings and sentence limits.
const READING = DEFAULT_CONFIG.speech
const pick = (text: string) => pickSentence(text, { shortMax: READING.shortSentenceChars, twoMax: READING.maxTwoSentenceChars })

describe('text', () => {
  // The 6 cases of 0.2.0's tests/test-sentence-rule.ps1 (its output as the expectation).
  test('pickSentence: a short first sentence takes the second while the two stay short', () => {
    expect(pick('完了しました。テストは42件すべて通っています。')).toBe('完了しました。テストは42件すべて通っています。')
    expect(pick('完了しました。認証まわりのリファクタリングを行いトークン検証を書き直しました。')).toBe(
      '完了しました。認証まわりのリファクタリングを行いトークン検証を書き直しました。',
    )
    expect(
      pick('完了しました。認証まわりのリファクタリングを行い、トークンの検証処理とセッション管理を全面的に書き直したうえで統合テストも追加しています。'),
    ).toBe('完了しました。')
    expect(pick('認証まわりのリファクタリングが完了し、テストは42件すべて通っています。次はデプロイです。')).toBe(
      '認証まわりのリファクタリングが完了し、テストは42件すべて通っています。',
    )
    expect(pick('ビルドとテストが完了しましたのでご確認を。次に進みます。')).toBe('ビルドとテストが完了しましたのでご確認を。')
    expect(pick('完了しました。')).toBe('完了しました。')
  })

  test('pickSentence: code, tables, links and URLs are not read; no sentence end takes the first 60 chars', () => {
    expect(pick('```ts\nconst a = 1\n```\n詳しくは[資料](https://x.example)を見てください。')).toBe('詳しくは資料を見てください。')
    expect(pick('| a | b |\n| 1 | 2 |\n表のとおりです。')).toBe('表のとおりです。')
    expect(pick('abc')).toBeNull()
    expect(pick('')).toBeNull()
    expect(pick('句点の無い長い文'.repeat(10))).toBe(`${'句点の無い長い文'.repeat(10).slice(0, 60)}。`)
  })

  test('pickSentence: a first sentence past 200 characters is read from its start, not from its middle', () => {
    const long = `冒頭です${'あ'.repeat(250)}`
    expect(pick(`${long}。次の文です。`)).toBe(`${long.slice(0, 60)}。`)
    // A stray mark before the first sentence is not such a sentence.
    expect(pick('。完了しました。')).toBe('完了しました。')
  })

  // The 25 cases of 0.2.0's tests/test-stop-case.ps1.
  test('stopCase: ask, trouble and done from the last two sentences', () => {
    const cases: Array<[ReturnType<typeof stopCase>, string]> = [
      ['done', 'レビューと最適化を完了し、setup.ps1の2手順で導入できるようになりました。BOMや戻り値の不具合も修正済みです。'],
      ['done', '移動後の動作確認です。新しい場所から読み上げています。'],
      ['done', '進行状況を確認しました。最初のチャンク（最大サイズのファイル群）を送信中です。'],
      ['ask', '作業フォルダがクラウド同期の対象に入っているため、音声キャッシュが同期されてオフラインで失敗します。生成物をローカルへ逃がす案ですが、配置場所はどちらにしましょうか。'],
      ['ask', 'ワークスペースの移動を確認し、実行時に壊れるハードコード3箇所を新パスへ修正しました。次のステップの番号をお選びください。'],
      ['ask', '原因のセッションを特定しました。移動により同期の問題は解消しています。履歴ごと再開するか、このまま続行するかどちらにしますか。'],
      ['ask', 'oldパスのファイル移動と外部参照の再設定が完了し、動作確認も取れました。現在稼働中のセッションがあるため旧ディレクトリの削除とコミットをどうするか、ご判断をお願いします。'],
      ['ask', '旧ワークスペースと新環境の全ファイル突合を終え、旧側はごみ箱へ移動しました。未コミットのVOICEVOXなどの扱いをどうしますか。'],
      ['ask', 'VOICEVOXを復旧し、APIとずんだもんの応答を確認しました。未pushのコミットと未コミットの変更について、どちらに対応しましょうか。'],
      ['ask', 'コミットは既に別経路でpushまで完了しており、内容は完全一致しています。サンプルのフォルダが消えていますが、原本やごみ箱にあり実害はありません。今後の対応をどちらにしましょうか。'],
      ['ask', '新リポジトリを作成し接続を完了させましたが、個人的なメモが含まれています。履歴から除外してpushするかどうか、ご判断をお願いします。'],
      ['ask', '移行が完了し、ファイル数は138件で完全一致しています。旧リポジトリの扱いなど4点について、ご判断をお願いします。'],
      ['trouble', 'テストが3件失敗しています。原因はまだ特定できていません。'],
      ['trouble', 'ビルドでエラーが出ています。状況を整理しました。'],
      ['trouble', '設定を見直しましたが、ENGINEに接続できていません。'],
      ['done', '認証エラーを修正しました。テストは42件すべて通っています。'],
      ['done', 'BOM欠落による文字化けの不具合を解消しました。動作確認も取れています。'],
      ['trouble', 'エラーを修正しましたが、まだ3件失敗しています。'],
      ['ask', 'テストが3件失敗しています。仕様の意図を確認したいので、ご判断をお願いします。'],
      ['done', '当初はエラーで停止していました。原因はパスの誤りでした。修正して全件通っています。'],
      ['ask', '対応方針は次のとおりです。| 案 | 内容 |\n| A | 即時 |\nどちらで進めますか。'],
      ['ask', 'これで実装に進んでよろしいですか。'],
      ['done', '完了しました。'],
      ['done', '1'],
      ['done', ''],
    ]
    for (const [want, text] of cases) expect([text, stopCase(text)]).toEqual([text, want])
  })

  test('stopCase: a problem said not to be there is not trouble', () => {
    const cases: Array<[ReturnType<typeof stopCase>, string]> = [
      ['done', 'テストを実行し、エラーはありませんでした。'],
      ['done', 'ビルドは通り、失敗もありません。'],
      ['done', '全件を確認しました。エラーなく完了しています。'],
      ['done', 'ログを見ましたが、エラーは出ていません。'],
      ['done', '再実行しました。テストは失敗していません。'],
      ['done', '不具合は見つかりませんでした。'],
      // One problem said not to be there does not hide another that is.
      ['trouble', 'エラーはありませんが、テストが3件失敗しています。'],
      ['trouble', 'エラーが消えません。原因を調べています。'],
    ]
    for (const [want, text] of cases) expect([text, stopCase(text)]).toEqual([text, want])
  })

  test('pickSentence: English sentences end at a period; a word is not cut; a minus stays', () => {
    expect(pick('I fixed the parser bug in config.json. All tests pass now.')).toBe('I fixed the parser bug in config.json.')
    expect(pick('Fixed. All tests pass.')).toBe('Fixed. All tests pass.')
    expect(pick('I fixed the parser bug and all of the tests pass now so the release is ready to go')).toBe('I fixed the parser bug and all of the tests pass now so the。')
    expect(pick('1. 設定を直しました。')).toBe('1. 設定を直しました。')
    expect(pick('終了コードは-1でした。')).toBe('終了コードは-1でした。')
    expect(pick('voice-notifyを2026-12-24に更新しました。')).toBe('voice notifyを2026 12 24に更新しました。')
  })

  test('speechText says the sign of a number', () => {
    const say = (t: string) => speechText(t, { ...READING, readings: {}, aloneReadings: {} })
    expect(say('終了コードは-1でした。')).toBe('終了コードはマイナス1でした。')
    expect(say('3-5件、2026-12-24、v1-2、--1')).toBe('3-5件、2026-12-24、v1-2、--1')
  })

  test('stopCase: a word that only names a thing, or counts none, is neither trouble nor a question', () => {
    const cases: Array<[ReturnType<typeof stopCase>, string]> = [
      ['done', 'エラーハンドリングを追加しました。'],
      ['done', '例外処理のテストを書きました。'],
      ['done', 'エラーメッセージを日本語にしました。'],
      ['done', 'テストは全件通り、失敗は0件です。'],
      ['done', '全件を流しました。0件の失敗でした。'],
      ['done', 'ご指示どおりに修正しました。'],
      ['done', 'WindowsとmacOSのどちらにも対応しました。'],
      // The real ones still count.
      ['trouble', 'エラー処理が失敗しています。'],
      ['trouble', 'エラーメッセージが出ています。'],
      ['trouble', 'エラーコード1で終了しました。'],
      ['trouble', '失敗は10件です。'],
      ['trouble', '10件の失敗があります。'],
      ['ask', '次の作業をご指示ください。'],
      ['ask', 'どちらにするか決めてください。'],
    ]
    for (const [want, text] of cases) expect([text, stopCase(text)]).toEqual([text, want])
  })

  test('a URL ends where Japanese begins', () => {
    const text = '結果はhttps://example.com/a?b=1を見てください。テストが失敗しています。'
    expect(stopCase(text)).toBe('trouble')
    expect(pick(text)).toBe('結果はを見てください。テストが失敗しています。')
    expect(stopCase('詳細は（https://example.com/a）にあります。どちらにしますか？')).toBe('ask')
  })

  test('stopCase: a long run with no sentence end does not widen the last two sentences', () => {
    // The 500 characters match as a sentence only by their last 200, which
    // leaves the エラー before them out of the tail.
    const text = `修正しました。${'あ'.repeat(240)}エラー${'い'.repeat(257)}以上です。`
    expect(stopCase(text)).toBe('done')
    // Text after the last sentence end still counts.
    expect(stopCase('修正しました。ただしテストが3件失敗しています')).toBe('trouble')
  })

  // The 17 replacements of 0.2.0's tests/test-readings.ps1 (how the engine then
  // reads them is checked by ear).
  test('convertReading: dictionary first, long all-caps words lowercased, word boundaries kept', () => {
    const cases: Array<[string, string]> = [
      ['FIXを入れました。', 'フィックスを入れました。'],
      ['fix と Fix も同じ読み。', 'フィックス と フィックス も同じ読み。'],
      ['テストは全件PASSです。', 'テストは全件パスです。'],
      ['FAILが2件、TODOが1件。', 'フェイルが2件、トゥードゥーが1件。'],
      ['READMEを更新しました。', 'リードミーを更新しました。'],
      ['npm test と tsc が通りました。', 'エヌピーエム test と ティーエスシー が通りました。'],
      ['JSONとAPIを直しました。', 'ジェイソンとエーピーアイを直しました。'],
      ['TASK 1677 は DONE です。', 'タスク 1677 は ダン です。'],
      ['Status: DONE_WITH_CONCERNS', 'ステータス: DONE_WITH_CONCERNS'],
      ['Status: DONE WITH CONCERNS', 'ステータス: ダン WITH concerns'],
      ['ADDRESSED と NARRATOR LABEL を直しました。', 'addressed と narrator label を直しました。'],
      ['HTTPS と VOICEVOX。', 'HTTPS と voicevox。'],
      ['FIXTUREとPREFIXの中のFIX。', 'fixtureとprefixの中のフィックス。'],
      ['FIX2 と PASS_1 も対象外。', 'FIX2 と PASS_1 も対象外。'],
      ['pnpm は npm と別に置き換える。', 'ピーエヌピーエム は エヌピーエム と別に置き換える。'],
      ['(FIX) / [PASS]', '(フィックス) / [パス]'],
      ['', ''],
    ]
    for (const [text, want] of cases) expect([text, convertReading(text, READING)]).toEqual([text, want])
  })

  // What the engine says for each, checked against ENGINE 0.25.2: 未達 is
  // ひつじたち, 3件 is さんげん; the replacements are みたつ and さんけん.
  test('convertReading: a word given an empty reading is left as it is', () => {
    expect(convertReading('DONEです', { ...READING, readings: { DONE: '' } })).toBe('DONEです')
  })

  test('convertReading: the shipped readings of words the engine misreads', () => {
    const cases: Array<[string, string]> = [
      ['目標は未達です。', '目標はみたつです。'],
      // A Japanese word is replaced with a Latin word right before it too.
      ['KPI未達のままです。', 'KPIみたつのままです。'],
      // 未達成 is read right as it is: 未達 inside it must not become みたつ成.
      ['未達成の項目があります。', 'みたっせいの項目があります。'],
      ['テストが3件失敗しています。', 'テストがさんけん失敗しています。'],
      // The 3 of a longer number is not the word 3件.
      ['13件あります。', '13件あります。'],
      ['v3件', 'v3件'],
      // を行って is いって to the engine (を行った it reads right); に行って and へ行って are いって.
      ['見直しを行ってください。', '見直しをおこなってください。'],
      ['次の画面へ行ってください。', '次の画面へ行ってください。'],
    ]
    for (const [text, want] of cases) expect([text, convertReading(text, READING)]).toEqual([text, want])
  })

  // What the engine says, checked against ENGINE 0.25.2: 行 alone is くだり
  // (該当行 is がいとうゆき, 行数 is くだりすう), 値 is ね, 空 is そら, 語 is
  // かたり, 節 is ふし. With the kanji in kana it reads each right.
  test('convertAlone: a word that stands alone takes its reading', () => {
    const cases: Array<[string, string]> = [
      ['この行は不要です。', 'このぎょうは不要です。'],
      ['ステータス行に出します。', 'ステータスぎょうに出します。'],
      ['末尾の行。', '末尾のぎょう。'],
      ['行', 'ぎょう'],
      ['どの行か分かりません。', 'どのぎょうか分かりません。'],
      ['値は10です。', 'あたいは10です。'],
      ['その値より大きいです。', 'そのあたいより大きいです。'],
      ['空の配列を返します。', 'からの配列を返します。'],
      ['中身を空にしました。', '中身をからにしました。'],
      ['同意の語だけです。', '同意のごだけです。'],
      ['この節を書き直しました。', 'このせつを書き直しました。'],
      ['行しかありません。', 'ぎょうしかありません。'],
      ['行そのものを開きます。', 'ぎょうそのものを開きます。'],
      ['値なら通ります。', 'あたいなら通ります。'],
      // A compound in the dictionary is taken whole, its other kanji kept.
      ['該当行を消しました。', '該当ぎょうを消しました。'],
      ['行数が多いです。', 'ぎょう数が多いです。'],
      ['各節を直しました。', '各せつを直しました。'],
      ['空配列を返します。', 'から配列を返します。'],
    ]
    for (const [text, want] of cases) expect([text, convertAlone(text, READING.aloneReadings)]).toEqual([text, want])
  })

  test('convertAlone: inside another word, or as the stem of a verb, it is left as it is', () => {
    const same = [
      // Verbs: 行う, 行く, 空く, 値する, 語る.
      '修正を行いました。', '確認を行って、直しました。', '行かないでください。', '行こうと思います。', '行なわれます。', '空いています。', '空かなければ鳴らします。', '検討に値します。', '経緯を語ります。',
      // A kanji before or after makes another word, which the engine knows.
      '実行は成功しました。', '実行数を数えます。', '空行を消しました。', '数値を返します。', '値段です。', '単語の一覧です。', '季節の変わり目です。', '安全行動です。',
      // After a digit it is a counter, read right as it is.
      '3行を直しました。', '１語にします。',
      // Words that end in the kanji after hiragana, which the engine knows (もどりち, しきいち).
      '戻り値を返します。', '返り値を確かめました。', 'しきい値を下げました。',
      '',
    ]
    for (const text of same) expect([text, convertAlone(text, READING.aloneReadings)]).toEqual([text, text])
  })

  test('convertAlone: a word given an empty reading is left as it is; the longest word wins', () => {
    expect(convertAlone('空の行は', { 行: 'ぎょう', 空: '' })).toBe('空のぎょうは')
    expect(convertAlone('行数は', { 行: 'ぎょう', 行数: 'ぎょう数' })).toBe('ぎょう数は')
    expect(convertAlone('行は', {})).toBe('行は')
    // A word whose reading is itself keeps a shorter one from matching inside it.
    expect(convertAlone('関数の戻り値は空です。', READING.aloneReadings)).toBe('関数の戻り値はからです。')
  })

  // The engine pauses at a space ("main に push 済み" is メイン、に、プッシュ、
  // 済み), and reads 分 after "2 " as わけ.
  test('closeGaps: a space between a Japanese character and a half-width one goes', () => {
    const cases: Array<[string, string]> = [
      ['main に push 済みです。', 'mainにpush済みです。'],
      ['2 分以内に終わります。', '2分以内に終わります。'],
      ['100%  です。', '100%です。'],
      // Between two half-width words the space keeps them apart.
      ['Claude Code の版です。', 'Claude Codeの版です。'],
      ['Task 7 で直しました。', 'Task 7で直しました。'],
      // Between two Japanese words it is a pause somebody meant (a heading and its text).
      ['結果 テストは通りました。', '結果 テストは通りました。'],
      ['', ''],
    ]
    for (const [text, want] of cases) expect([text, closeGaps(text)]).toEqual([text, want])
  })

  test('speechText: no space stays around a word the readings turn into kana', () => {
    expect(speechText('npm test も PASS です。未達は 3件です。', READING)).toBe('エヌピーエムtestもパスです。みたつはさんけんです。')
  })

  test('speechText: the words that stand alone are read after the spaces go', () => {
    expect(speechText('README の行を 3件直しました。', READING)).toBe('リードミーのぎょうをさんけん直しました。')
  })

  test('clearSpeech drops markdown marks; cleanSummary drops a lead-in and keeps the first line', () => {
    expect(clearSpeech('**太字**と`code`と# 見出し')).toBe('太字 と code と 見出し')
    expect(cleanSummary('要約：直しました。\n補足です。', 60)).toEqual({ text: '直しました。' })
    expect(cleanSummary('要約:\n直しました。', 60)).toEqual({ text: '直しました。' })
    expect(cleanSummary('  \n ', 60)).toEqual({ error: 'empty-reply' })
    expect(cleanSummary('あ'.repeat(181), 60)).toEqual({ error: 'too-long (181)' })
  })
})
