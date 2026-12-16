export function parametrosBomba(params) {
  const entrada = {};
  for (const campo of ['bomba', 'grupo', 'empresa', 'filial']) {
    const valor = params.get(campo);
    if (!/^\d+$/.test(valor ?? '') || !Number.isSafeInteger(Number(valor)) || Number(valor) <= 0) {
      throw new Error(`Informe ${campo} como inteiro positivo.`);
    }
    entrada[campo] = Number(valor);
  }
  return entrada;
}

export const SQL_BOMBA = `SELECT h.cod_bomba, t.cod_tanque, t.cod_material,
  (SELECT MAX(TRIM(m.descricao)) FROM material.material m WHERE m.cod_material=t.cod_material) AS descricao_material,
  t.cod_almoxarifado, t.capacidade
FROM posto.histbomba h
JOIN posto.tanque t ON t.cod_tanque=h.cod_tanque
 AND t.cod_grupoempresa=h.cod_grupoempresa AND t.cod_empresa=h.cod_empresa AND t.cod_filial=h.cod_filial
WHERE h.cod_bomba=:bomba AND h.cod_grupoempresa=:grupo AND h.cod_empresa=:empresa AND h.cod_filial=:filial
 AND h.dt_inicio <= SYSDATE AND (h.dt_fim IS NULL OR h.dt_fim >= SYSDATE)
ORDER BY h.dt_inicio DESC`;

export async function atenderBomba(req, res, url, consultar) {
  if (url.pathname === '/api/abastecimento/conflito') {
    const json = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(b)); };
    if (req.method !== 'GET') { json(405, { mensagem: 'Utilize GET.' }); return true; }
    const grupo = Number(url.searchParams.get('grupo'));
    const empresa = Number(url.searchParams.get('empresa'));
    const filial = Number(url.searchParams.get('filial'));
    const equipamento = Number(url.searchParams.get('equipamento'));
    const data = url.searchParams.get('data') || '';
    const inicio = url.searchParams.get('inicio') || '';
    const fim = url.searchParams.get('fim') || '';
    if (![grupo, empresa, filial, equipamento].every(n => Number.isSafeInteger(n) && n > 0) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(data) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(inicio) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(fim)) {
      json(400, { mensagem: 'Informe GEF, equipamento, data e horários válidos.' }); return true;
    }
    const minutos = hora => Number(hora.slice(0, 2)) * 60 + Number(hora.slice(3, 5));
    const inicioMin = minutos(inicio);
    const fimMin = minutos(fim);
    if (inicioMin === fimMin) { json(400, { mensagem: 'Hora início e hora fim não podem ser iguais.' }); return true; }
    const intervaloViraDia = fimMin < inicioMin;
    try {
      const rows = await consultar(`SELECT cod_abast, TO_CHAR(hora_ini,'HH24:MI') AS hora_ini, TO_CHAR(hora_fim,'HH24:MI') AS hora_fim,
          TO_CHAR(data,'YYYY-MM-DD') AS data_registro
        FROM posto.abastecimento
        WHERE cod_grupoempresa=:grupo AND cod_empresa=:empresa AND cod_filial=:filial
          AND cod_equipamento=:equipamento
          AND TRUNC(data) BETWEEN TO_DATE(:data,'YYYY-MM-DD')-1 AND TO_DATE(:data,'YYYY-MM-DD')+1
        ORDER BY data, hora_ini`, { grupo, empresa, filial, equipamento, data });
      const alvoDia = Date.parse(`${data}T00:00:00Z`);
      const alvoInicio = inicioMin;
      const alvoFim = fimMin + (intervaloViraDia ? 1440 : 0);
      const conflitos = rows.filter(row => {
        const diaLancamento = Date.parse(`${String(row.DATA_REGISTRO).slice(0, 10)}T00:00:00Z`);
        const deslocamentoDia = Math.round((diaLancamento - alvoDia) / 86400000) * 1440;
        const ini = minutos(String(row.HORA_INI).slice(0, 5)) + deslocamentoDia;
        let fimLancamento = minutos(String(row.HORA_FIM).slice(0, 5)) + deslocamentoDia;
        if (fimLancamento < ini) fimLancamento += 1440;
        return ini < alvoFim && fimLancamento > alvoInicio;
      });
      json(200, { conflitos: conflitos.map(row => ({ codigo: row.COD_ABAST, horaInicio: row.HORA_INI, horaFim: row.HORA_FIM })) });
    } catch { json(503, { mensagem: 'Não foi possível conferir os lançamentos do equipamento no sistema.' }); }
    return true;
  }
  if (url.pathname === '/api/abastecimento/ultimo-km') {
    const json = (s, b) => { res.writeHead(s, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(b)); };
    if (req.method !== 'GET') { json(405, { mensagem: 'Utilize GET.' }); return true; }
    const equipamento = Number(url.searchParams.get('equipamento'));
    const grupo = Number(url.searchParams.get('grupo'));
    if (![equipamento, grupo].every(n => Number.isSafeInteger(n) && n > 0)) { json(400, { mensagem: 'Informe equipamento e grupo válidos.' }); return true; }
    try {
      const rows = await consultar(`SELECT * FROM (
        SELECT km_ho, TO_CHAR(data, 'YYYY-MM-DD') AS data_registro
        FROM posto.abastecimento
        WHERE cod_equipamento=:equipamento AND cod_grupoempresaequipamento=:grupo AND km_ho IS NOT NULL
        ORDER BY data DESC NULLS LAST, hora_fim DESC NULLS LAST, cod_abast DESC
      ) WHERE ROWNUM=1`, { equipamento, grupo });
      json(200, { kmHr: rows[0]?.KM_HO ?? null, data: rows[0]?.DATA_REGISTRO ?? null });
    } catch { json(503, { mensagem: 'Não foi possível consultar o último Km/Hr.' }); }
    return true;
  }
  if (url.pathname !== '/api/abastecimento/bomba') return false;
  const json = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); json(405, { mensagem: 'Utilize GET.' }); return true; }
  let parametros;
  try { parametros = parametrosBomba(url.searchParams); }
  catch (erro) { json(400, { mensagem: erro.message }); return true; }
  try {
    const rows = await consultar(SQL_BOMBA, parametros);
    if (!rows.length) { json(404, { mensagem: 'Bomba sem tanque vigente para este GEF.' }); return true; }
    if (rows.length > 1) { json(409, { mensagem: 'Há mais de um vínculo vigente para a bomba. Revise o cadastro.' }); return true; }
    const r = rows[0];
    json(200, { codBomba: r.COD_BOMBA, codTanque: r.COD_TANQUE, codMaterial: r.COD_MATERIAL,
      descricaoMaterial: r.DESCRICAO_MATERIAL, codAlmoxarifado: r.COD_ALMOXARIFADO, capacidade: r.CAPACIDADE });
  } catch { json(503, { mensagem: 'Não foi possível consultar o cadastro da bomba no Oracle.' }); }
  return true;
}
