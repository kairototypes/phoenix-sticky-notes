import type { Options } from './settings'

export type SettingKind = 'toggle'|'number'|'text'|'folders'|'dropdown'|'example'|'action'
export interface SettingSpec {
  id: string
  key?: keyof Options
  kind: SettingKind
  en: string
  ja: string
  desc?: [string, string]
  modeDependent?: boolean
  minimum?: number
  waitRange?: boolean
  choices?: Record<string, [string, string]>
}
export interface SettingSection {
  id: string
  en: string
  ja: string
  items: SettingSpec[]
}

export const settingSections: SettingSection[] = [{
  id:'phoenix', en:'Phoenix behavior', ja:'Phoenix の挙動', items:[{
    id:'mode', key:'mode', kind:'toggle', en:'Phoenix Mode', ja:'Phoenix モード',
    desc:[
      'Reopen the detached list once after it closes. Manual opening cancels the pending return. Waits are whole seconds from the shortest through the longest value.',
      '別窓を閉じると1回だけ自動で再表示します。手動で開いた場合は予約を解除します。待機は最短から最長までの整数秒から選びます。'
    ]
  }, {
    id:'min', key:'min', kind:'number', en:'Shortest time before reopening (s)',
    ja:'再表示までの最短時間（秒）', minimum:1, modeDependent:true, waitRange:true
  }, {
    id:'max', key:'max', kind:'number', en:'Longest time before reopening (s)',
    ja:'再表示までの最長時間（秒）', minimum:1, modeDependent:true, waitRange:true
  }, {
    id:'farewell', key:'farewell', kind:'toggle', en:'Message when closing',
    ja:'閉じたときのメッセージ', modeDependent:true
  }, {
    id:'flame', key:'flame', kind:'dropdown', en:'Phoenix effect', ja:'Phoenix の再表示効果',
    modeDependent:true, choices:{off:['Off','なし'], subtle:['Subtle','控えめ'], dramatic:['Dramatic','ドラマチック']}
  }]
}, {
  id:'windows', en:'Windows and startup', ja:'表示とウィンドウ', items:[
    {id:'color-enabled', key:'colorEnabled', kind:'toggle', en:'Enable note colors', ja:'カラー表示を有効化',
      desc:['Turning this off preserves existing color properties.', 'オフにしても既存の color プロパティは保持します。']},
    {id:'color-mode', key:'colorMode', kind:'dropdown', en:'Note coloring', ja:'色付けモード',
      desc:[
        'Automatic coloring applies to Markdown files directly in the selected folder, including external edits. It runs after 2 seconds of inactivity or when editing ends. Manual colors are preserved.',
        '自動色付けは保存先直下のMarkdownが対象です。入力や外部更新から2秒後、または編集終了時に色を付けます。手動の色は保持します。'
      ],
      choices:{off:['Off','オフ'], suggest:['Suggest a color','おすすめ表示'], auto:['Automatic','自動色付け']}},
    {id:'color-strategy', key:'colorStrategy', kind:'dropdown', en:'Automatic coloring strategy',
      ja:'自動色付けの方式',
      desc:[
        'Content keeps the 0.4.0 classifier. Impression uses illustrative cue scores, Similarity uses local character n-grams, and Random is stable per note path.',
        'Contentは0.4.0の分類器を維持します。Impressionは例示的な手掛かり、Similarityはローカル文字n-gram、Randomはノートpathごとの安定値を使います。'
      ],
      choices:{
        content:['Content (0.4.0 classifier)','Content（0.4.0分類器）'],
        impression:['Impression','Impression（印象）'],
        similarity:['Similarity','Similarity（類似度）'],
        random:['Random per note','Random（ノート別）']
      }},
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
