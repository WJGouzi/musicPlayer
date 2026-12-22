// Use version annotations, not free-standing English words in a title.
// Keep the same rule in the standalone NetEase bundle and the native FM filter.
const annotation = /(?:^|[\s/·|丨—–_-])(?:live|现场|演唱会|巡演|音乐节|concert|伴奏|instrumental|karaoke|ktv|消音|翻唱|cover|翻自|二创|改编|remix|dj|mashup|电音|慢摇|变速|加速|降速|降调|升调|sped\s*up|slowed|nightcore|8d|片段|试听|demo|acapella|清唱|纯享|剧情版|戏腔|钢琴版|吉他版|弦乐版|音乐盒|八音盒|古筝|萨克斯|小提琴|翻弹|翻奏|弹唱|重新编曲|全新编曲|重制|重录|语录|念白|有声|广播|电台|播客|朗读|解说|串烧|合集|medley|mixtape|未发行|花絮|acoustic|remaster(?:ed)?)(?=$|[\s/·|丨—–_-]|版|ver\.?|[\u3400-\u9fff])/iu;
const suffix = /(?:原版伴奏|纯伴奏|伴奏版?|现场版|翻唱版|混音版|加速版|降速版|慢速版|女声版|男声版|女版|男版|dj版|remix版|纯享版|剧情版|抖音版|片段版?|钢琴版|吉他版|弦乐版|清唱版|重制版|重录版|演奏版|纯音乐版?)$/iu;

export function isNonStandardFmVersion(title: string): boolean {
  const text = String(title || '').normalize('NFKC').replace(/<[^>]+>/g, '').trim();
  if (!text) return false;
  if (suffix.test(text) || /^(?:翻唱|翻自|cover|改编自|二创|dj)\s*[:：·《-]/iu.test(text)) return true;
  const tagged = (part: string) => annotation.test(part.replace(/(\d)(live|remix)/gi, '$1 $2'));
  for (const match of text.matchAll(/[(【\[]([^)}】\]]+)[)】\]]/gu)) {
    if (tagged(match[1])) return true;
  }
  return text.split(/\s+-\s*|[丨|·—–_]/u).slice(1).some(tagged);
}
