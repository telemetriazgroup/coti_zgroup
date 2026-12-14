const SEED = [
  {
    code: 'venta-repuestos',
    title: 'CONDICIONES PARA VENTA DE REPUESTOS',
    blocks: [
      {
        title: 'Nota',
        lines: [
          'La presente cotización no incluye servicio de envío a domicilio ni a agencia de transporte.',
          'No incluye mano de obra para la instalación del repuesto en destino.',
          'No contempla exámenes médicos, permisos ni homologaciones que sean requeridos para el ingreso de nuestro personal a las instalaciones del cliente.',
        ],
      },
    ],
  },
  {
    code: 'alquiler-power-pack-42',
    title: 'CONDICIONES PARA ALQUILER DE POWER PACK - 42 TOMAS',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Servicio de mantenimiento preventivo y suministro de insumos.',
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
          'Materiales o el cableado necesario para la instalación que conecta hacia su tablero eléctrico.',
          'No incluye combustible.',
        ],
      },
      {
        title: 'Requisitos para el alquiler del equipo',
        lines: [
          'Presentar una orden de servicio (OS)',
          'Firmar un contrato por el periodo del alquiler',
          'Proporcionar una garantía, ya sea mediante depósito por el valor del equipo o a través de una carta fianza.',
        ],
      },
    ],
  },
  {
    code: 'alquiler-undermount-clip-on',
    title: 'CONDICIONES PARA ALQUILER GENERADOR UNDERMOUNT - CLIP ON',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Servicio de mantenimiento preventivo y suministro de insumos.',
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
          'Combustible; únicamente cuenta con una reserva de 10 galones.',
          'Acoplamiento sobre chasis.',
        ],
      },
      {
        title: 'Requisitos para el alquiler del equipo',
        lines: [
          'Presentar una orden de servicio (OS)',
          'Firmar un contrato por el periodo del alquiler',
        ],
      },
    ],
  },
  {
    code: 'alquiler-reefer-zstore-x',
    title: 'CONDICIONES PARA ALQUILER (REEFER // ZSTORE X)',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Instalación dentro de Lima Metropolitana',
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
          'Capacitación del funcionamiento del equipo',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
        ],
      },
      {
        title: 'Requisitos para el alquiler del equipo',
        lines: [
          'Presentar una orden de servicio (OS)',
          'Firmar un contrato por el periodo del alquiler.',
        ],
      },
    ],
  },
  {
    code: 'alquiler-madurador',
    title: 'CONDICIONES PARA ALQUILER (MADURADOR)',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Servicio de mantenimiento preventivo y suministro de insumos.',
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
        ],
      },
      {
        title: 'Requisitos para el alquiler del equipo',
        lines: [
          'Presentar una orden de servicio (OS)',
          'Firmar un contrato por el periodo del alquiler',
        ],
      },
      {
        title: 'El cliente debe considerar los siguientes accesorios para la instalación del madurador móvil',
        lines: ['Suministro de agua', 'Balón de etileno', 'Flujómetro', 'Válvula reguladora de presión'],
      },
    ],
  },
  {
    code: 'servicio-transporte-refrigerado',
    title: 'CONDICIONES PARA SERVICIO DE TRANSPORTE REFRIGERADO',
    blocks: [
      {
        title: 'Nota',
        lines: [
          'Punto de salida: Callao (Zgroup)',
          'Punto de carga: Callao (APM)',
          'Punto de entrega: Callao (Ransa)',
          'Tiempo de carga y descarga: Máximo 4 horas en cada punto (LIMA) / 6 horas (PROVINCIA)',
          'El costo pasado la hora es de $.25.00 + IGV.',
        ],
      },
      { title: 'Incluye', lines: ['Generador con combustible'] },
      {
        title: 'No incluye',
        lines: ['Servicio de estiba', 'Seguro de Carga', 'No incluye pernocte de unidad'],
      },
      { title: 'Certificación', lines: ['Somos una empresa con Certificación BASC'] },
    ],
  },
  {
    code: 'alquiler-reefer-usda',
    title: 'ALQUILER DE CONTENEDOR REEFER 40 O 20 (THERMO KING) - MAGNUM PLUS MP400 CON CERTIFICACIÓN USDA',
    blocks: [
      {
        title: 'Requisitos para la instalación de sensores USDA',
        lines: [
          'Para cada contenedor reefer de 40 RH, se requieren 03 sensores USDA de 2.5 mm para la puesta en marcha.',
          'Adicionalmente, debe contar con 03 sensores USDA de 2.5 mm de contingencia.',
        ],
      },
      {
        title: 'Incluye',
        lines: [
          'Calibración de sensores y puesta en marcha del sistema Cold Treatment (trabajo en conjunto con SAASA).',
          'Descarga de información.',
        ],
      },
      {
        title: 'Nota',
        lines: [
          'En caso de cualquier imprevisto que retrase el inicio o la culminación del protocolo Cold Treatment, se aplicará un cargo adicional.',
        ],
      },
      {
        title: 'Incluye - Contenedor reefer',
        lines: [
          'Instalación dentro de Lima Metropolitana',
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
          'Capacitación del funcionamiento del equipo',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
        ],
      },
      {
        title: 'Implementos que brinda el cliente',
        lines: ['Hielo', 'Cubo de agua', 'Cinta ducto (01 por acompañamiento)'],
      },
      {
        title: 'Requisitos para el alquiler del equipo',
        lines: ['Presentar una orden de servicio (OS)', 'Firmar un contrato por el periodo del alquiler'],
      },
    ],
  },
  {
    code: 'servicio-manipuleo-grua',
    title: 'CONDICIONES PARA SERVICIO DE MANIPULEO (GRUA)',
    blocks: [
      {
        title: 'Condiciones',
        lines: [
          'Servicio incluye 02 horas de espera por punto de descarga, al término de la segunda hora se facturará 35.00 USD + IGV por hora o fracción transcurrida.',
          'Servicio de manipuleo por descarga se brindará siempre en cuando se cuente con las condiciones necesarias para las maniobras de posicionamiento, caso contrario el cliente deberá contar con su propio servicio de manipuleo.',
          'Servicio de manipuleo con camion grua, no incluye uso de montacargas ni grua telescopica',
          'No incluye exámenes médicos, ni homologaciones para el ingreso del personal a las instalaciones del cliente.',
        ],
      },
    ],
  },
  {
    code: 'servicio-almacenamiento-refrigerado',
    title: 'CONDICIONES PARA SERVICIO DE ALMACENAMIENTO REFRIGERADO',
    blocks: [
      {
        title: 'SERVICIO DE ALMACENAMIENTO REFRIGERADO - PRODUCTO EN RANGO DENTRO DE ZGROUP',
        lines: [
          'HORARIO DE ATENCIÓN DE LUNES A SÁBADO DE 08:00 AM – 06:00 PM (REFRIGERIO DE 12:30 P.M A 1:30 P.M)',
        ],
      },
      {
        title: 'Incluye',
        lines: ['Contenedor reefer 40 pies', 'Conexionado', 'Monitoreo de temperatura'],
      },
      {
        title: 'No incluye',
        lines: [
          'Las tarifas no aplican para horarios extraordinarios (domingos, feriados o fuera del horario de atención)',
          'Servicio de estiba',
          'Servicio de manipuleo',
          'Seguro de carga',
          'Materiales como strech film, pallets, cintas y precintos de seguridad, etc.',
        ],
      },
      {
        title: 'Costos adicionales',
        lines: [
          'Montacarga: $ 35.00 + IGV por hora',
          'Stacker de llenos o vacíos: $35.00 + IGV por movimiento',
          'Hora extraordinaria: $45 + IGV por hora',
        ],
      },
      {
        title: 'NOTA',
        lines: [
          'El producto debe ingresar a temperatura de registro +/- una tolerancia de 2°C en caso de no cumplir con la temperatura de almacén del producto, la cual pasará a golpe de frío a cuenta y riesgo del cliente.',
          'Somos una empresa con Certificación BASC',
        ],
      },
    ],
  },
  {
    code: 'venta-reefer-zstore-xl',
    title: 'CONDICIONES PARA VENTA (REEFER - ZSTORE XL)',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
          'Capacitación del funcionamiento del equipo.',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
        ],
      },
      {
        title: 'Garantía',
        lines: [
          'La garantía para el equipo de refrigeración se garantiza únicamente si se realizan los mantenimientos correspondientes a cargo de Zgroup.',
        ],
      },
      {
        title: 'LA GARANTÍA DE ZGROUP NO SE APLICA A LA (S) UNIDAD (ES)',
        lines: [
          'Hayan sido instaladas, sometidas a mantenimiento, reparaciones o alteraciones que a criterio de Zgroup, afecten su integridad, o si dichos trabajos han sido realizados por una empresa distinta a Zgroup.',
          'Hayan sido mal utilizadas, manipuladas de manera negligente o involucradas en accidentes.',
          'Instalación de cualquier accesorio, repuesto o software no aprobado por zgroup.',
          'Daños ocasionados por agentes externos (gases, líquidos u otros) que ocasionen el deterioro del equipo.',
        ],
      },
    ],
  },
  {
    code: 'venta-madurador',
    title: 'CONDICIONES PARA VENTA (MADURADOR)',
    blocks: [
      {
        title: 'Incluye',
        lines: [
          'Servicio de conectividad y asistencia para realización de pruebas del equipo.',
          'Capacitación del funcionamiento del equipo.',
        ],
      },
      {
        title: 'No incluye',
        lines: [
          'Servicio de transporte y manipuleo en destino.',
          'Viáticos como pasajes, hospedaje, alimentación y el transporte de insumos para el personal técnico que se desplace a provincia.',
          'Exámenes médicos (como prueba COVID), permiso o cualquier homologación requerida para permitir el ingreso a nuestro personal a las instalaciones del cliente.',
        ],
      },
      {
        title: 'El cliente debe considerar los siguientes accesorios para la instalación del madurador móvil',
        lines: ['Suministro de agua', 'Balón de etileno', 'Flujómetro', 'Válvula reguladora de presión'],
      },
      {
        title: 'Garantía',
        lines: [
          'La garantía para el equipo de refrigeración se garantiza únicamente si se realizan los mantenimientos correspondientes a cargo de Zgroup.',
          'Somos una empresa con Certificación BASC',
        ],
      },
    ],
  },
];

async function seedContractConditions(pool) {
  for (let i = 0; i < SEED.length; i += 1) {
    const row = SEED[i];
    await pool.query(
      `INSERT INTO contract_conditions (code, title, blocks, sort_order)
       VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (code) DO NOTHING`,
      [row.code, row.title, JSON.stringify(row.blocks), i + 1]
    );
  }
}

module.exports = { seedContractConditions, SEED };
