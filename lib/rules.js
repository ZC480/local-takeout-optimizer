import { getLocalWeekday } from './brands.js'

export function yuanToCents(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return Math.round(value * 100)
}

export function centsToYuanString(cents) {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0
  const sign = safe < 0 ? '-' : ''
  const abs = Math.abs(safe)
  const yuan = Math.floor(abs / 100)
  const rem = abs % 100
  return `${sign}¥${yuan}.${String(rem).padStart(2, '0')}`
}

export function normalizePaymentPerk(raw) {
  if (!raw || typeof raw !== 'object') return null
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : ''
  const discount = typeof raw.discount === 'number' && Number.isFinite(raw.discount) ? raw.discount : 0
  if (!name || discount <= 0) return null

  const minSpend =
    typeof raw.minSpend === 'number' && Number.isFinite(raw.minSpend) && raw.minSpend >= 0
      ? raw.minSpend
      : 0

  const weekday =
    Number.isInteger(raw.weekday) && raw.weekday >= 1 && raw.weekday <= 7 ? raw.weekday : undefined
  const dayOfMonth =
    Number.isInteger(raw.dayOfMonth) && raw.dayOfMonth >= 1 && raw.dayOfMonth <= 31
      ? raw.dayOfMonth
      : undefined
  const channel =
    typeof raw.channel === 'string' && raw.channel.trim() ? raw.channel.trim() : 'all'

  return {
    name,
    minSpend,
    discount,
    ...(weekday !== undefined ? { weekday } : {}),
    ...(dayOfMonth !== undefined ? { dayOfMonth } : {}),
    channel,
  }
}

export function isPerkActiveToday(perk, now = new Date()) {
  if (!perk) return false
  if (perk.weekday !== undefined && perk.weekday !== getLocalWeekday(now)) return false
  if (perk.dayOfMonth !== undefined && perk.dayOfMonth !== now.getDate()) return false
  return true
}

export function getDailyPaymentReminders(paymentPerks = [], now = new Date()) {
  if (!Array.isArray(paymentPerks)) return []
  return paymentPerks
    .map(normalizePaymentPerk)
    .filter((p) => p !== null && isPerkActiveToday(p, now))
}

export function matchActivePaymentPerks(paymentPerks = [], { channel = 'all', spendCents = 0, now = new Date() } = {}) {
  const activeToday = getDailyPaymentReminders(paymentPerks, now)
  const matched = activeToday
    .filter((p) => {
      if (p.channel !== 'all' && channel !== 'all' && p.channel !== channel) return false
      return spendCents >= yuanToCents(p.minSpend)
    })
    .map((p) => ({
      ...p,
      minSpendCents: yuanToCents(p.minSpend),
      discountCents: yuanToCents(p.discount),
    }))
    .sort((a, b) => b.discountCents - a.discountCents)
  return matched
}

export function normalizeCustomRules(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { brands: [], paymentPerks: [] }
  }
  const brands = Array.isArray(raw.brands)
    ? raw.brands.filter((b) => b && typeof b === 'object' && typeof b.id === 'string' && typeof b.name === 'string')
    : []
  const paymentPerks = Array.isArray(raw.paymentPerks)
    ? raw.paymentPerks.map(normalizePaymentPerk).filter(Boolean)
    : []
  return { brands, paymentPerks }
}
