const SEED = [
  {
    code: 'garantia-equipo-frio',
    label: 'Garantía de equipo de frío',
    options: [
      { code: 'garantia-mp5000', label: 'MP5000: 10 años' },
      { code: 'garantia-mp4000', label: 'MP4000: 7 años' },
    ],
  },
  {
    code: 'plazo-entrega',
    label: 'Plazo de entrega',
    options: [
      { code: 'plazo-30', label: '30 días' },
      { code: 'plazo-45', label: '45 días' },
      { code: 'plazo-60', label: '60 días' },
    ],
  },
  {
    code: 'forma-pago',
    label: 'Forma de pago',
    options: [
      { code: 'pago-50-50', label: '50% a la orden de compra - 50% contraentrega' },
      { code: 'pago-total', label: 'Pago total' },
    ],
  },
  {
    code: 'vigencia-oferta',
    label: 'Vigencia de oferta',
    options: [
      { code: 'vigencia-7-calendario', label: '7 días calendario' },
      { code: 'vigencia-5-habiles', label: '5 días hábiles' },
    ],
  },
];

async function seedContractTerms(pool) {
  for (let i = 0; i < SEED.length; i += 1) {
    const field = SEED[i];
    await pool.query(
      `INSERT INTO contract_term_fields (code, label, sort_order)
       VALUES ($1, $2, $3)
       ON CONFLICT (code) DO NOTHING`,
      [field.code, field.label, i + 1]
    );
    const { rows } = await pool.query(`SELECT id FROM contract_term_fields WHERE code = $1`, [field.code]);
    if (!rows[0]) continue;
    for (let j = 0; j < field.options.length; j += 1) {
      const option = field.options[j];
      await pool.query(
        `INSERT INTO contract_term_options (field_id, code, label, sort_order)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (code) DO NOTHING`,
        [rows[0].id, option.code, option.label, j + 1]
      );
    }
  }
}

module.exports = { seedContractTerms, SEED };
