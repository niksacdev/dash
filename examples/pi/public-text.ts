// Model templates sometimes emit control tokens inside an ordinary text block.
const privateMarker = /<\s*\||<\s*[a-z_]+\s*\|>|<\s*\/?\s*(?:channel|think|thinking|thought|analysis|reasoning)\b|(?:`{3,}|~{3,})[ \t]*(?:analysis|think(?:ing)?|thought|reasoning)\b/i;

export function hasPrivateChannelMarker(text:string):boolean {
  let visible=text;
  for(let i=0;i<3;i++) {
    if(privateMarker.test(visible)) return true;
    const decoded=visible.replace(/\\u([a-f\d]{4})/gi,(_match,code:string)=>String.fromCharCode(parseInt(code,16)))
      .replace(/\\([\\/])/g,"$1");
    if(decoded===visible) return false;
    visible=decoded;
  }
  return privateMarker.test(visible) || /\\u[a-f\d]{4}/i.test(visible);
}

/** Preserve a clean public suffix only for a single, unambiguous leading private block. */
export function publicSuffix(text:string):string {
  const trimmed=text.trim();
  const xml=/^<think>([\s\S]*?)<\/think>([\s\S]*)$/i;
  const gemma=/^<\|channel>thought\s+([\s\S]*?)<channel\|>([\s\S]*)$/;
  const block=xml.exec(trimmed) ?? gemma.exec(trimmed);
  if(block && !hasPrivateChannelMarker(block[1])) return block[2].trim();
  return trimmed;
}

/** Only public, single-line metadata may be persisted or synchronized. */
export function publicAgentMetadata(value:string):boolean {
  return !!value.trim() && !/[\u0000-\u001f\u007f<>\u2028\u2029]|(?:bearer\s+\S|sk-[A-Za-z0-9_-]{10,})/i.test(value)
    && !hasPrivateChannelMarker(value);
}
