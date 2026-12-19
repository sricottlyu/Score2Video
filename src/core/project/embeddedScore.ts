// 一次编码，保存与自动恢复都复用同一个字符串。分块避免大谱撑爆调用栈。
export function encodeScore(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 24576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + 24576))));
  }
  return parts.join('');
}

export function decodeScore(encoded: string): Uint8Array {
  try {
    if (!encoded) throw new Error();
    const raw = atob(encoded);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  } catch {
    throw new Error('工程内嵌的曲谱数据已损坏。');
  }
}
