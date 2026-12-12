import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const falha = (mensagem, status = 400) => Object.assign(new Error(mensagem), { status });
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function validarAbastecimento(body) {
  const numero = (campo, opcional = false, decimal = false) => {
    const texto = String(body[campo] ?? '').trim().replace(',', '.');
    if (!texto && opcional) return null;
    const n = Number(texto);
    if (!/^\d+(\.\d+)?$/.test(texto) || !Number.isFinite(n) || n < 0 || (!decimal && (!Number.isSafeInteger(n) || n === 0))) throw falha(`Informe ${campo} válido.`);
    return n;
  };
  const gef = String(body.gef ?? '').trim().match(/^(\d+)\/(\d+)\/(\d+)$/);
  if (!gef || gef.slice(1).some(v => !Number.isSafeInteger(Number(v)) || Number(v) <= 0)) throw falha('Configure o GEF como grupo/empresa/filial.');
  // O gatilho atual do ERP fixa o grupo 1 na tabela intermediária.
  if (Number(gef[1]) !== 1) throw falha('O gatilho do ERP permite este envio somente para o grupo 1.');
  const data = String(body.data ?? '');
  const partes = data.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!partes) throw falha('Informe a data no formato DD/MM/AAAA.');
  const [, dia, mes, ano] = partes.map(Number);
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (ano < 1900 || d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) throw falha('Data inválida.');
  for (const campo of ['horaInicio', 'horaFim']) if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(body[campo] ?? '')) throw falha(`Informe ${campo} no formato HH:MM.`);
  if (body.hora && !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.hora)) throw falha('Informe Hora no formato HH:MM.');
  const observacao = [String(body.observacao ?? '').trim(), body.hora ? `Hora informada: ${body.hora}` : ''].filter(Boolean).join('\n');
  if (Buffer.byteLength(observacao, 'utf8') > 4000) throw falha('Observação muito longa (máximo 4000 bytes).');
  const entrada = { grupo: Number(gef[1]), empresa: Number(gef[2]), filial: Number(gef[3]), data,
    inicio: body.horaInicio, fim: body.horaFim, funcionario: numero('codFuncionario'), frentista: numero('frentista'), equipamento: numero('codEquipamento'),
    bomba: numero('bomba'), pessoa: numero('pessoa'), quantidade: numero('quantidade', false, true), km: numero('kmHr', false, true),
    servico: numero('servico', true), fazenda: numero('fazenda', true), talhao: numero('talhao', true), observacao };
  if (entrada.quantidade <= 0) throw falha('Quantidade deve ser maior que zero.');
  return entrada;
}

export const SQL_INSERT = `INSERT INTO CSINTEGRACAO.ABASTECIMENTOS_POSTO
 (COD_GRUPOEMPRESA,COD_EMPRESA,COD_FILIAL,COD_GRUPOEMPRESAEQUIPAMENTO,COD_EQUIPAMENTO,
 COD_FUNCIONARIO,FRENTISTA,COD_PESSOA,COD_BOMBA,DATA,QTDE_LITROS,KM_HO,HORA_INI,HORA_FIM,
 COD_OPERACAOAGRICOLA,COD_FAZENDA,TALHAO,OBSERVACAO,IDENTIFICACAO)
 VALUES (:grupo,:empresa,:filial,:grupo,:equipamento,:funcionario,:frentista,:pessoa,:bomba,
 TO_DATE(:data,'DD/MM/YYYY'),:quantidade,:km,:inicio,:fim,:servico,:fazenda,:talhao,:observacao,:identificacao)
 RETURNING COD_ABAST INTO :codigo`;

export function criarEnvioAbastecimento({ consultar, gravar, lerBody, banco }) {
  banco.exec('CREATE TABLE IF NOT EXISTS envios (chave TEXT PRIMARY KEY, hash TEXT NOT NULL, codigo TEXT)');
  return async (req, res, url) => {
    if (url.pathname !== '/api/abastecimento/enviar') return false;
    const json = (status, value) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(value)); };
    try {
      if (req.method !== 'POST') throw falha('Método não permitido.', 405);
      const e = validarAbastecimento(await lerBody(req));
      const chave = hash([e.grupo,e.empresa,e.filial,e.equipamento,e.data,e.inicio]);
      const identificacao = `AGROAUTOMOTIVO:${chave}`;
      const fingerprint = hash(e);
      const recibo = codigo => ({ codigo: String(codigo), status: 'Recebido na integração', mensagem: 'Recebido em CSINTEGRACAO.ABASTECIMENTOS_POSTO.', aviso: e.talhao ? 'O gatilho atual do ERP não repassa o talhão ao módulo POSTO.' : null });
      const anterior = banco.prepare('SELECT * FROM envios WHERE chave=?').get(chave);
      if (anterior && anterior.hash !== fingerprint) throw falha('Já existe envio para este equipamento, data e horário com dados diferentes.', 409);
      if (anterior?.codigo) { json(200, recibo(anterior.codigo)); return true; }
      const encontrados = await consultar('SELECT COD_ABAST FROM CSINTEGRACAO.ABASTECIMENTOS_POSTO WHERE IDENTIFICACAO=:identificacao', { identificacao });
      if (encontrados.length) {
        const codigo = encontrados[0].COD_ABAST;
        banco.prepare('INSERT OR REPLACE INTO envios(chave,hash,codigo) VALUES (?,?,?)').run(chave, fingerprint, String(codigo));
        json(200, recibo(codigo)); return true;
      }
      if (anterior) throw falha('Envio anterior ainda sem confirmação. Não será duplicado; solicite a conferência na API.', 409);
      const referencias = { bomba:e.bomba, grupo:e.grupo, empresa:e.empresa, filial:e.filial, data:e.data };
      const tanques = await consultar(`SELECT t.COD_MATERIAL,t.COD_ALMOXARIFADO FROM POSTO.HISTBOMBA h
        JOIN POSTO.TANQUE t ON t.COD_TANQUE=h.COD_TANQUE AND t.COD_GRUPOEMPRESA=h.COD_GRUPOEMPRESA AND t.COD_EMPRESA=h.COD_EMPRESA AND t.COD_FILIAL=h.COD_FILIAL
        WHERE h.COD_BOMBA=:bomba AND h.COD_GRUPOEMPRESA=:grupo AND h.COD_EMPRESA=:empresa AND h.COD_FILIAL=:filial
        AND TRUNC(h.DT_INICIO)<=TO_DATE(:data,'DD/MM/YYYY') AND (h.DT_FIM IS NULL OR TRUNC(h.DT_FIM)>=TO_DATE(:data,'DD/MM/YYYY'))`, referencias);
      if (tanques.length !== 1 || !tanques[0].COD_MATERIAL || !tanques[0].COD_ALMOXARIFADO) throw falha('Bomba sem um único tanque/material/almoxarifado válido na data informada.');
      const vinculos = await consultar(`SELECT t.COD_GRUPO_CLIENTE FROM POSTO.EQUIPAMENTO_TIPOCLIENTE e
        JOIN POSTO.TIPOCLIENTE t ON t.COD_TIPOCLIENTE=e.COD_TIPOCLIENTE
        WHERE e.COD_EQUIPAMENTO=:equipamento AND e.COD_GRUPOEMPRESA=:grupo AND e.COD_EMPRESA=:empresa AND e.COD_FILIAL=:filial
        AND TRUNC(e.DATA_INICIO)<=TO_DATE(:data,'DD/MM/YYYY') AND (e.DATA_TERMINO IS NULL OR TRUNC(e.DATA_TERMINO)>=TO_DATE(:data,'DD/MM/YYYY'))`,
        { equipamento:e.equipamento, grupo:e.grupo, empresa:e.empresa, filial:e.filial, data:e.data });
      if (vinculos.length !== 1) throw falha('Equipamento sem um único tipo de cliente válido na data e GEF informados.');
      if ([8,9].includes(Number(vinculos[0].COD_GRUPO_CLIENTE))) throw falha('Transferência para comboio e aferição exigem um fluxo próprio; este envio é de abastecimento de equipamento.');
      const duplicados = await consultar(`SELECT COD_EQUIPAMENTO FROM POSTO.ABAST_INTERMEDIARIA
        WHERE COD_GRUPOEMPRESA=:grupo AND COD_EMPRESA=:empresa AND COD_FILIAL=:filial
        AND COD_EQUIPAMENTO=:equipamento AND DATA=TO_DATE(:data,'DD/MM/YYYY') AND HORA_INI=:inicio AND ROWNUM=1`,
        { grupo:e.grupo, empresa:e.empresa, filial:e.filial, equipamento:e.equipamento, data:e.data, inicio:e.inicio });
      if (duplicados.length) throw falha('Já existe abastecimento no POSTO para este equipamento, data e hora inicial. Confira o registro existente.', 409);
      // Reserva durável: uma falha de rede no commit não autoriza uma segunda inserção.
      const reserva = banco.prepare('INSERT OR IGNORE INTO envios(chave,hash) VALUES (?,?)').run(chave, fingerprint);
      if (!reserva.changes) throw falha('Este apontamento já está em processamento. Tente consultar novamente.', 409);
      let commitIniciado = false;
      try {
        const codigo = await gravar(async (conexao, driver) => {
          try {
            const resultado = await conexao.execute(SQL_INSERT, { ...e, identificacao, codigo: { dir: driver.BIND_OUT, type: driver.NUMBER } }, { autoCommit: false });
            const id = resultado.outBinds?.codigo?.[0];
            if (id == null) throw new Error('Oracle não retornou o código.');
            commitIniciado = true;
            await conexao.commit();
            banco.prepare('UPDATE envios SET codigo=? WHERE chave=?').run(String(id), chave);
            return id;
          } catch (erro) { await conexao.rollback().catch(() => {}); throw erro; }
        });
        json(201, recibo(codigo));
      } catch (erro) {
        if (!commitIniciado) banco.prepare('DELETE FROM envios WHERE chave=? AND codigo IS NULL').run(chave);
        throw erro;
      }
    } catch (erro) {
      const codigoOracle = /^ORA-\d+/.exec(String(erro.message))?.[0];
      json(erro.status || 503, { mensagem: erro.status ? erro.message : `Não foi possível confirmar o envio${codigoOracle ? ` (${codigoOracle})` : ''}. O apontamento permanece salvo; tente novamente para conferir a confirmação.` });
    }
    return true;
  };
}

let handler;
export async function atenderEnvioAbastecimento(req, res, url, consultar, gravar, lerBody) {
  if (url.pathname !== '/api/abastecimento/enviar') return false;
  if (!handler) {
    const pasta = new URL('./data/', import.meta.url);
    mkdirSync(pasta, { recursive: true });
    handler = criarEnvioAbastecimento({ consultar, gravar, lerBody, banco: new DatabaseSync(fileURLToPath(new URL('abastecimentos-envios.sqlite', pasta))) });
  }
  return handler(req, res, url);
}
