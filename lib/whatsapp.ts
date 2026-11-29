/**
 * Turn a stored contact number into a WhatsApp chat link.
 * Stored numbers may include country codes, spaces or a leading "+".
 * A bare 10-digit Indian number gets the +91 country code added.
 */
export function whatsappHref(phone: string): string {
  const digits = (phone || "").replace(/\D/g, "");
  if (!digits) return "https://wa.me/";
  const normalized = digits.startsWith("00") ? digits.slice(2) : digits;
  const withCountryCode = normalized.length === 10 ? `91${normalized}` : normalized;
  return `https://wa.me/${withCountryCode}`;
}
