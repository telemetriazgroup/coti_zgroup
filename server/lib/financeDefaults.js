const { pool } = require('../config/db');

const SETTINGS_KEY = 'finance_defaults';
const MARKETS = ['NACIONAL', 'INTERNACIONAL'];

function sanitizeDefaults(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return { ...raw };
}

function normalizeFinanceDefaultsByMarket(raw) {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw.NACIONAL || raw.INTERNACIONAL)) {
    return {
      NACIONAL: sanitizeDefaults(raw.NACIONAL),
      INTERNACIONAL: sanitizeDefaults(raw.INTERNACIONAL || raw.NACIONAL),
    };
  }
  const shared = sanitizeDefaults(raw);
  return {
    NACIONAL: { ...shared },
    INTERNACIONAL: { ...shared },
  };
}

async function getFinanceDefaults(market = null) {
  try {
    const { rows } = await pool.query(`SELECT value FROM app_settings WHERE key = $1`, [SETTINGS_KEY]);
    if (rows[0]?.value && typeof rows[0].value === 'object') {
      const scoped = normalizeFinanceDefaultsByMarket(rows[0].value);
      if (market && MARKETS.includes(market)) return scoped[market];
      return scoped;
    }
  } catch (err) {
    if (err.code !== '42P01') throw err;
  }
  if (market && MARKETS.includes(market)) return {};
  return normalizeFinanceDefaultsByMarket({});
}

async function saveFinanceDefaults(params, actorId) {
  const value = normalizeFinanceDefaultsByMarket(params);
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at)
     VALUES ($1, $2::jsonb, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET
       value = EXCLUDED.value,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [SETTINGS_KEY, JSON.stringify(value), actorId || null]
  );
  return value;
}

module.exports = {
  SETTINGS_KEY,
  MARKETS,
  getFinanceDefaults,
  saveFinanceDefaults,
  sanitizeDefaults,
  normalizeFinanceDefaultsByMarket,
};
