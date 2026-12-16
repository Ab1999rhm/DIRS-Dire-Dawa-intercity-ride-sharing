export const sanitizeEthiopianPhoneInput = (value) => (
  String(value || '').replace(/\D/g, '').slice(0, 10)
);

export const normalizeEthiopianPhoneNumber = (value) => {
  const phone = String(value || '').trim();
  const digits = phone.replace(/\D/g, '');
  if (phone.startsWith('+251') && /^251[97]\d{8}$/.test(digits)) {
    return `0${digits.slice(3)}`;
  }
  return sanitizeEthiopianPhoneInput(phone);
};

export const isValidEthiopianPhoneNumber = (value) => /^0?[97]\d{8}$/.test(String(value || '').trim());
