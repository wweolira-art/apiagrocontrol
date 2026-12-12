export async function atenderFrentistasBomba(req, res, url, consultar) {
  if (url.pathname !== '/api/abastecimento/frentistas') return false;
  const json = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
  if (req.method !== 'GET') { json(405, { mensagem: 'Método não permitido.' }); return true; }
  const bomba=Number(url.searchParams.get('bomba')),grupo=Number(url.searchParams.get('grupo')),empresa=Number(url.searchParams.get('empresa')),filial=Number(url.searchParams.get('filial'));
  const data=url.searchParams.get('data') || new Date().toLocaleDateString('en-CA');
  if (![bomba,grupo,empresa,filial].every(n=>Number.isSafeInteger(n)&&n>0) || !/^\d{4}-\d{2}-\d{2}$/.test(data) || !Number.isFinite(Date.parse(`${data}T00:00:00Z`))) { json(400,{mensagem:'Informe bomba, GEF e data válidos.'});return true; }
  try {
    const rows=await consultar(`SELECT DISTINCT f.COD_FUNCIONARIO AS COD_FUNCIONARIO, f.COD_FUNCIONARIO AS COD_FRENTISTA, p.COD_PESSOA AS COD_PESSOA, TRIM(s.CSCFUNCIONARIO) AS NOME
      FROM POSTO.HIST_FRENTISTA_BOMBA f
      JOIN AGRICOLA.SGA_FUNCIONARIO s ON s.CDGFUNCIONARIO=f.COD_FUNCIONARIO AND s.IDNATIVO='S'
      JOIN RH.FUNCIONARIO rf ON rf.COD_GRUPOEMPRESA=f.COD_GRUPOEMPRESA AND rf.COD_FUNCIONARIO=f.COD_FUNCIONARIO
      JOIN RH.FISICA fi ON fi.CPF=rf.CPF
      JOIN RH.PESSOA p ON p.COD_PESSOA=fi.COD_PESSOA
      WHERE f.COD_BOMBA=:bomba AND f.COD_GRUPOEMPRESA=:grupo
      AND TRUNC(f.DATA_INICIO)<=TO_DATE(:data,'YYYY-MM-DD')
      AND (f.DATA_FIM IS NULL OR TRUNC(f.DATA_FIM)>=TO_DATE(:data,'YYYY-MM-DD'))
      AND EXISTS (SELECT 1 FROM POSTO.HISTBOMBA h WHERE h.COD_BOMBA=f.COD_BOMBA
        AND h.COD_GRUPOEMPRESA=:grupo AND h.COD_EMPRESA=:empresa AND h.COD_FILIAL=:filial
        AND TRUNC(h.DT_INICIO)<=TO_DATE(:data,'YYYY-MM-DD')
        AND (h.DT_FIM IS NULL OR TRUNC(h.DT_FIM)>=TO_DATE(:data,'YYYY-MM-DD')))
      ORDER BY TRIM(s.CSCFUNCIONARIO)`,{bomba,grupo,empresa,filial,data});
    const frentistas=rows.map(r=>({codFuncionario:Number(r.COD_FUNCIONARIO),codFrentista:Number(r.COD_FRENTISTA),codPessoa:Number(r.COD_PESSOA),nome:String(r.NOME).trim()}));
    json(200,{frentistas,funcionarios:frentistas});
  } catch { json(503,{mensagem:'Não foi possível consultar os frentistas cadastrados nesta bomba.'}); }
  return true;
}
