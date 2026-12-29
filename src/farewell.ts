export const farewells = [
  {ja:'また会おう。', en:'See you again.'},
  {ja:'逃げられると思った？', en:'Thought you could get away?'},
  {ja:'何度でも蘇るさ。', en:"I'll rise again. And again."},
  {ja:'ちょっと灰になってくる。', en:'Off to be ashes for a bit.'},
  {ja:'閉じたな？', en:'So, you closed me?'},
  {ja:'不死鳥って知ってる？', en:'Ever heard of a phoenix?'},
  {ja:'これは一時的な別れだ。', en:'This is only a temporary goodbye.'},
  {ja:'復活の準備に入ります。', en:'Preparing for resurrection.'},
  {ja:'消したつもりかね？', en:"You think I'm gone?"},
  {ja:'まだ俺のターンは終わってない。', en:"My turn isn't over yet."}
] as const

export function pickFarewell(japanese: boolean, random = Math.random) {
  return farewells[Math.floor(random() * farewells.length)][japanese ? 'ja' : 'en']
}
