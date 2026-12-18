// Token values are signed i128 on the wire. Keep the decimal representation exact.
function precision(decimals: number) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 38)
    throw new Error('Token precision must be between 0 and 38 decimal places.');
}
export function tokenUnits(input: string, decimals: number): string {
  precision(decimals);
  if (input.length > 80 || !/^(0|[1-9]\d*)(\.\d+)?$/.test(input))
    throw new Error('Enter a non-negative amount without separators or exponents.');
  const [whole, fraction = ''] = input.split('.');
  if (fraction.length > decimals) throw new Error(`Use at most ${decimals} decimal places.`);
  const units = BigInt(whole + fraction.padEnd(decimals, '0'));
  if (units >= 1n << 127n) throw new Error('Amount exceeds i128.');
  return units.toString();
}
export function tokenDisplay(raw: string, decimals: number): string {
  precision(decimals);
  if (!/^-?\d+$/.test(raw)) throw new Error('Enter whole raw units.');
  const digits = raw.replace(/^-/, '').padStart(decimals + 1, '0');
  if (!decimals) return raw;
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return (raw.startsWith('-') ? '-' : '') + digits.slice(0, -decimals) + (fraction ? '.' + fraction : '');
}
