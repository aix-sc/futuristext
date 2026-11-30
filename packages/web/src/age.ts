/** 生年月日（YYYY-MM-DD）から、基準日の満年齢を返す。不正な値は null */
export function ageOn(birthdate: string | undefined | null, now: Date = new Date()): number | null {
  if (!birthdate || !/^\d{4}-\d{2}-\d{2}$/.test(birthdate)) return null;
  const [y, m, d] = birthdate.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return age;
}

/** 保護者の同意が要る年齢（民法上の未成年：18歳未満） */
export const ADULT_AGE = 18;
