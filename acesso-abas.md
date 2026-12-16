# Liberação de abas por e-mail

As permissões são armazenadas na tabela `acesso_abas` do SQLite compartilhado em `CONTROLE_AGRICOLA_DB_PATH`, relacionadas ao usuário por `id_usuario`. Na primeira inicialização em que essa tabela estiver vazia, a API importa as permissões existentes do endpoint definido em `ORDS_ACESSO_ABA_URL` (por padrão, `app_acesso_aba_api`). Depois da importação, consultas e alterações são locais e não dependem da ORDS. Cada linha representa uma liberação de aba; sem linhas, não há abas operacionais liberadas além das obrigatórias.

Em Administração → Acesso por e-mail, informe o e-mail cadastrado, consulte, marque as abas e salve. Também é possível selecionar um e-mail com liberações existentes. A configuração vale em qualquer aparelho em que a conta entrar. Não concede perfil administrativo: essas telas ainda exigem perfil admin na sessão. A própria configuração permanece sempre disponível para administradores.

Os identificadores válidos são mapa, cadastros, insumos, mao-de-obra, salvos, perdas, biometria, talhoes-admin, usuarios e conexao. O servidor valida esses identificadores e usa o `id_usuario` da sessão autenticada, nunca um identificador informado pelo operador, nas consultas de acesso próprio.

Rotas da API do app:

- GET /api/acesso/abas: liberações da sessão atual.
- GET /api/acessos/abas: lista de liberações, somente administrador.
- GET /api/acessos/abas/EMAIL: consulta administrativa.
- PUT /api/acessos/abas/EMAIL: corpo com abas, somente administrador.

Na importação inicial, a API percorre todas as páginas da ORDS e grava as permissões em uma transação SQLite. Depois disso, consultas e alterações são locais. Alterações são transacionais no SQLite compartilhado.

O menu e as rotas do app respeitam as liberações. As rotas operacionais mapeadas da API também consultam a tabela. As integrações ORDS diretas existentes continuam dependendo dos privilégios próprios do serviço/banco.

As permissões são atualizadas no login, ao voltar ao primeiro plano e a cada 30 segundos enquanto o app está ativo. O cache offline é separado por e-mail e URL da API; dados de outro usuário ou do antigo modelo por dispositivo não são reutilizados. Uma revogação reflete no aparelho quando ele voltar a consultar a API; nas chamadas protegidas a API verifica o estado atual.

O antigo arquivo `dispositivos.json` não é mais consultado. As permissões existentes na ORDS são importadas na primeira inicialização se a tabela SQLite estiver vazia; liberações antigas por aparelho não são migradas automaticamente, pois não possuem vínculo com um usuário.

## Configuração da importação inicial

Configure `CONTROLE_AGRICOLA_DB_PATH` para o arquivo SQLite existente e `ORDS_ACESSO_ABA_URL` para a importação inicial. `ORDS_ACESSO_ABA_TOKEN` é opcional e fica apenas no servidor quando usado.

O endpoint ORDS é usado somente para leitura durante a importação inicial; a API não altera nem remove registros da ORDS. Após a importação, a aplicação não depende da ORDS para consultar ou salvar permissões.

O teste scripts/test-acesso-aba.mjs cria um e-mail técnico aleatório em example.invalid, confirma inclusão/leitura/revogação e remove suas linhas ao terminar. Não altera usuários reais. Não executa testes no cadastro operacional ou na folha.
