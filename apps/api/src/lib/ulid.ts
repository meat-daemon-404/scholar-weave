const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function generateUlid(nowMs = Date.now()): string {
  const timeChars = new Array<string>(10);
  let t = nowMs;
  for (let i = 9; i >= 0; i--) {
    timeChars[i] = CROCKFORD[t % 32]!;
    t = Math.floor(t / 32);
  }

  const randomBytes = new Uint8Array(10);
  crypto.getRandomValues(randomBytes);

  // Encode 80 random bits into 16 Crockford Base32 chars (5 bits each)
  let bitBuffer = 0;
  let bitCount = 0;
  const randChars: string[] = [];
  for (const byte of randomBytes) {
    bitBuffer = (bitBuffer << 8) | byte;
    bitCount += 8;
    while (bitCount >= 5) {
      bitCount -= 5;
      randChars.push(CROCKFORD[(bitBuffer >> bitCount) & 0x1f]!);
    }
  }

  return timeChars.join('') + randChars.slice(0, 16).join('');
}
