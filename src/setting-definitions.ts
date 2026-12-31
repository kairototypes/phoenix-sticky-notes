import type { Options } from './settings'
import type { ColorMode, ColorStrategy } from './color-strategies'

export const colorModeDescriptions: Record<ColorMode,[string,string]> = {
  off:['No automatic coloring or suggestions. You can still choose colors yourself.',
    '自動で色を付けたり、おすすめを表示したりしません。自分で色を選ぶことはできます。'],
  suggest:['The palette suggests a color using your selected strategy. It does not change the note until you choose a color.',
    '選んだ判定方式で、おすすめの色をパレットに表示します。自分で選ぶまで付箋の色は変わりません。'],
  auto:['Colors notes in the current save location when you finish editing, or shortly after typing or external changes. Normal automatic coloring keeps colors you chose yourself.',
    '現在の保存先の付箋に、編集終了時や入力・外部変更の少し後に自動で色を付けます。自分で付けた色は通常の自動色付けでは変えません。']
}

export const colorStrategyDescriptions: Record<ColorStrategy,[string,string]> = {
  content:['Chooses a predefined color based on the type of content.',
    '文章の内容の種類に合わせて、あらかじめ決めた色を選びます。'],
  impression:['Chooses a color based on the impression conveyed by words in the text. Keeps the current color when the choice is unclear.',
    '文章に含まれる言葉から印象を見て、色を選びます。判断しにくいときは今の色を残します。'],
  similarity:['Uses the arrangement of characters to choose a color. Similarly written text tends to get similar colors; it does not compare meaning.',
    '文字の並びを手掛かりに色を決めます。似た書き方の文章は似た色になりやすいですが、意味の近さは比べません。'],
  random:['Chooses a color based on the note’s location. Editing the text does not change the color. Renaming or moving the note may change it.',
    '付箋の保存場所をもとに色を決めます。文章を編集しても色は変わりません。名前や保存場所を変えると色が変わることがあります。']
}


export type SettingKind = 'toggle'|'number'|'range'|'text'|'folders'|'dropdown'|'example'|'action'
export interface SettingSpec {
  id: string
  key?: keyof Options
  keys?: (keyof Options)[]
  kind: SettingKind
  en: string
  ja: string
  desc?: [string, string]
  modeDependent?: boolean
  minimum?: number
  featureGroupStart?:boolean
  choices?: Record<string, [string, string]>
}
export interface SettingSection {
  id: string
  en: string
  ja: string
  items: SettingSpec[]
}

export const settingSections: SettingSection[] = [{
  id:'phoenix', en:'Phoenix', ja:'Phoenix', items:[{
    id:'mode', key:'mode', kind:'toggle', en:'Phoenix Mode', ja:'Phoenix モード',
    desc:[
      'Reopen the detached list after it closes. Choose Sleep forever to stop automatic revival. Manually reopening the detached list resumes it.',
      '閉じた付箋一覧の別窓を待機時間後に再表示します。「永遠の眠りにつく」で自動再表示を停止し、別窓を手動で開くと再開します。'
    ]
  }, {
    id:'wait-range', keys:['min','max'], kind:'range', en:'Reopening delay (s)',
    ja:'再表示までの時間（秒）', minimum:1, modeDependent:true
  }, {
    id:'farewell', key:'farewell', kind:'toggle', en:'Message when closing',
    ja:'閉じたときのメッセージ', modeDependent:true
  }, {
    id:'flame', key:'flame', kind:'dropdown', en:'Phoenix effect', ja:'Phoenix の再表示効果',
    modeDependent:true, choices:{off:['Off','なし'], subtle:['Subtle','控えめ'], dramatic:['Dramatic','ドラマチック']}
  }]
}, {
  id:'toppings', en:'Optional features', ja:'追加機能', items:[
    {id:'quick-memo-enabled',key:'quickMemoEnabled',kind:'toggle',en:'Quick memo',ja:'クイックメモ',desc:['Assign a key to Create quick memo in Settings → Hotkeys. Also available from the command palette. No default key.','設定 → ホットキーで「クイックメモを作成」にキーを割り当てます。コマンドからも使えます。既定のキー割り当てはありません。']},
    {id:'body-copy',key:'bodyCopy',kind:'toggle',en:'Copy text',ja:'本文コピー',desc:['Copy the note body in one click.','付箋の本文をワンクリックでコピーします']},
    {id:'search-enabled',key:'searchEnabled',kind:'toggle',featureGroupStart:true,en:'Search',ja:'検索',desc:['Find notes by title or text.','タイトルと本文から付箋を探せます']},
    {id:'pin-enabled',key:'pinEnabled',kind:'toggle',en:'Pin notes',ja:'付箋のピン留め',desc:['Keep frequently used notes at the top of the list.','よく使う付箋を一覧の上部に固定します']},
    {id:'sort-enabled',key:'sortEnabled',kind:'toggle',en:'Sort notes',ja:'並べ替え',desc:['Sort by last update, creation time or title.','更新日時、作成日時、タイトルで付箋の表示順を変えます']},
    {id:'archive-enabled',key:'archiveEnabled',kind:'toggle',featureGroupStart:true,en:'Archive',ja:'アーカイブ',desc:['Move notes out of the list and restore them later.','付箋を一覧から外し、後で取り出せるように保存します']},
    {id:'promotion-enabled',key:'promotionEnabled',kind:'toggle',en:'Move to a regular note',ja:'正式ノートへ移動',desc:['Move a sticky note to another folder as a regular note.','付箋を通常のノートとして別のフォルダに移します。']},
    {id:'color-enabled', key:'colorEnabled', kind:'toggle',featureGroupStart:true, en:'Enable note colors', ja:'カラー表示',
      desc:['Show note colors and choose them in the palette.', '付箋の色を表示し、パレットから選べます']},
    {id:'color-mode', key:'colorMode', kind:'dropdown', en:'Note coloring', ja:'色付けモード',
      desc:colorModeDescriptions.off,
      choices:{off:['Off','オフ'], suggest:['Suggest a color','おすすめ表示'], auto:['Automatic','自動色付け']}},
    {id:'color-strategy', key:'colorStrategy', kind:'dropdown', en:'Color strategy',
      ja:'判定方式',
      desc:colorStrategyDescriptions.content,
      choices:{
        content:['Content (classifier v0.4.0)','内容分類'],
        impression:['Impression','印象'],
        similarity:['Similarity','類似度'],
        random:['Random per note','ランダム']
      }},
    {id:'filter-enabled',key:'filterEnabled',kind:'toggle',en:'Color filter',ja:'色フィルター',desc:['Show only notes with selected colors.','指定した色の付箋だけを表示します']}
  ]
}, {
  id:'windows', en:'Windows and startup', ja:'表示とウィンドウ', items:[
    {id:'sidebar', key:'sidebar', kind:'toggle', en:'Open the list in the sidebar', ja:'起動時に一覧をサイドバーへ表示'},
    {id:'startup', key:'startup', kind:'toggle', en:'Open the list in a separate window', ja:'起動時に一覧を別窓へ表示'},
    {id:'pinned', key:'pinned', kind:'toggle', en:'Keep list window on top', ja:'一覧の別窓を最前面に表示'},
    {id:'popupPinned', key:'popupPinned', kind:'toggle', en:'Keep note windows on top', ja:'個別ノートの窓を最前面に表示'},
    {id:'width', key:'width', kind:'number', en:'Initial list width (px)', ja:'一覧の初期幅（px）',
      desc:['Used when no list window bounds were saved. The last saved position and size take priority.',
        '保存済みの位置とサイズがない場合だけ使用します。再表示時は前回の位置とサイズを優先します。']},
    {id:'height', key:'height', kind:'number', en:'Initial list height (px)', ja:'一覧の初期高さ（px）'},
    {id:'popupWidth', key:'popupWidth', kind:'number', en:'New note window width (px)', ja:'新しい個別窓の幅（px）'},
    {id:'popupHeight', key:'popupHeight', kind:'number', en:'New note window height (px)', ja:'新しい個別窓の高さ（px）'}
  ]
}, {
  id:'storage', en:'Storage and naming', ja:'保存先と命名', items:[
    {id:'folders', key:'folders', kind:'folders', en:'Save locations', ja:'保存先',
      desc:['Select or enter / for the Vault root. + adds one input; confirm by suggestion or Enter. Blank stays unconfirmed.',
        'Vault 直下は / を選択または入力します。+ で入力欄を追加し、候補または Enter で確定します。空欄は確定できません。']},
    {id:'template', key:'template', kind:'text', en:'Filename template', ja:'ファイル名テンプレート',
      desc:[
        'Before Obsidian 1.16, blank starts with “Untitled.md” and adds a number when the name exists. Obsidian 1.16 and later use the standard new-note name. Tokens: {prefix}, {date}.',
        'Obsidian 1.16 未満では空欄から「無題のファイル.md」で開始し、同名時に連番を付けます。1.16 以降は標準の新規ノート名です。{prefix} と {date} を指定できます。'
      ]},
    {id:'prefix', key:'prefix', kind:'text', en:'Prefix', ja:'接頭辞',
      desc:['Inserted only when the template contains {prefix}.', 'テンプレートに {prefix} がある場合だけ挿入します。']},
    {id:'dateFormat', key:'dateFormat', kind:'text', en:'Date format', ja:'日時形式',
      desc:['Used for {date}, without changing the filename template.', 'テンプレートの {date} を置き換える形式です。']},
    {id:'name-example', kind:'example', en:'Generated filename example', ja:'ファイル名の生成例'}
  ]
}, {
  id:'editing', en:'Editing', ja:'編集', items:[
    {id:'preview', key:'preview', kind:'number', en:'Preview lines', ja:'プレビュー行数', minimum:1},
    {id:'rows', key:'rows', kind:'number', en:'Editor lines', ja:'編集行数', minimum:10},
    {id:'delay', key:'delay', kind:'number', en:'Autosave delay (ms)', ja:'自動保存待機（ミリ秒）', minimum:0}
  ]
}, {
  id:'recovery', en:'Draft recovery', ja:'下書きの復旧', items:[
    {id:'rescue', kind:'action', en:'Unmatched drafts', ja:'復旧先不明の下書き'}
  ]
}]

export function flatSettingSpecs() {
  return settingSections.flatMap(section => section.items)
}

export function settingsRendererFor(declarativeAvailable: boolean) {
  return declarativeAvailable ? 'definitions' : 'display'
}

/** Keep persisted definitions intact; only presentation is scoped by capability. */
export function availableSettings(desktop:boolean) {
  if(desktop)return settingSections
  return settingSections.filter(section=>section.id!=='phoenix').map(section=>section.id==='windows'?
    {...section,items:section.items.filter(spec=>spec.key==='sidebar')}:section)
}
