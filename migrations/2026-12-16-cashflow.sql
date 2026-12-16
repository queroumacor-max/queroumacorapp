-- Fluxo de Caixa do portal (Cali Colors) — Fase 1
-- ────────────────────────────────────────────────────────────────────────
-- Tela nova "💰 Fluxo de Caixa" no portal: contas bancárias (saldo), livro de
-- lançamentos (entradas/saídas, previsto/realizado) e dívidas. Modelo enxuto
-- inspirado no cashflow do JR (fin_cashflow + bank_accounts + categorias),
-- mas com valor em numeric (não text) e já com os ganchos pra Fase 2 (import
-- automático da conta do Banco do Brasil): colunas `provider`/`external_id`.
--
-- RLS: SÓ admin do portal lê e escreve (is_portal_admin()). Dado financeiro
-- da empresa NÃO pode ser legível por usuário comum/anon — diferente de
-- `stores`, que é diretório público. service_role (rotas do servidor)
-- ignora RLS e é o que a Fase 2 vai usar pra gravar o extrato do BB.

-- set_updated_at() já existe no banco; CREATE OR REPLACE defensivo pra este
-- arquivo rodar sozinho em qualquer ordem.
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- ── Contas bancárias ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cf_contas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  banco text NOT NULL,                       -- ex.: "Banco do Brasil"
  apelido text,                              -- nome curto na tela ("BB Principal")
  agencia text,
  conta text,                                -- pode ser mascarada (últimos dígitos)
  tipo text NOT NULL DEFAULT 'corrente'
    CHECK (tipo IN ('corrente','poupanca','outro')),
  saldo_atual numeric(14,2) NOT NULL DEFAULT 0,  -- Fase 1: digitado; Fase 2: BB atualiza
  saldo_em date,                             -- "saldo em" (data de referência)
  provider text NOT NULL DEFAULT 'manual'    -- 'manual' | 'bb'
    CHECK (provider IN ('manual','bb')),
  external_account_id text,                  -- id da conta no BB (Fase 2)
  ativo boolean NOT NULL DEFAULT true,
  ordem int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cf_contas_ativo_ordem ON public.cf_contas (ativo, ordem);

-- ── Categorias ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cf_categorias (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  nome text NOT NULL UNIQUE,
  tipo text NOT NULL DEFAULT 'ambos'
    CHECK (tipo IN ('entrada','saida','ambos')),
  ordem int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ── Dívidas ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cf_dividas (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  credor text NOT NULL,                       -- a quem se deve
  descricao text,
  valor_total numeric(14,2) NOT NULL DEFAULT 0,
  parcelas int NOT NULL DEFAULT 1 CHECK (parcelas >= 1),
  valor_parcela numeric(14,2),               -- valor de cada parcela (opcional)
  dia_vencimento int CHECK (dia_vencimento BETWEEN 1 AND 31),
  proximo_vencimento date,
  categoria text,
  conta_id bigint REFERENCES public.cf_contas (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'aberta'
    CHECK (status IN ('aberta','quitada')),
  observacao text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cf_dividas_status ON public.cf_dividas (status, proximo_vencimento);

-- ── Lançamentos (livro de fluxo de caixa) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.cf_lancamentos (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  data date NOT NULL DEFAULT CURRENT_DATE,    -- data do lançamento
  vencimento date,                            -- vencimento (para "a pagar/receber")
  tipo text NOT NULL CHECK (tipo IN ('entrada','saida')),
  valor numeric(14,2) NOT NULL CHECK (valor >= 0),
  descricao text NOT NULL,
  categoria text,
  quem text,                                  -- cliente / fornecedor (counterparty)
  conta_id bigint REFERENCES public.cf_contas (id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'previsto'
    CHECK (status IN ('previsto','realizado')),
  conta_fixa boolean NOT NULL DEFAULT false,
  observacao text,
  divida_id bigint REFERENCES public.cf_dividas (id) ON DELETE SET NULL,  -- parcela de dívida
  origem text NOT NULL DEFAULT 'manual'       -- 'manual' | 'bb'
    CHECK (origem IN ('manual','bb')),
  external_id text,                           -- id da transação no BB (Fase 2, dedup)
  created_by text,                            -- auth.uid() de quem lançou
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cf_lanc_data ON public.cf_lancamentos (data DESC);
CREATE INDEX IF NOT EXISTS idx_cf_lanc_status ON public.cf_lancamentos (status, tipo);
CREATE INDEX IF NOT EXISTS idx_cf_lanc_conta ON public.cf_lancamentos (conta_id);
-- Dedup do import do BB: a mesma transação (origem+id) nunca entra 2x.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cf_lanc_external
  ON public.cf_lancamentos (origem, external_id)
  WHERE external_id IS NOT NULL;

-- ── updated_at triggers ────────────────────────────────────────────────────
DROP TRIGGER IF EXISTS trg_cf_contas_updated_at ON public.cf_contas;
CREATE TRIGGER trg_cf_contas_updated_at BEFORE UPDATE ON public.cf_contas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS trg_cf_dividas_updated_at ON public.cf_dividas;
CREATE TRIGGER trg_cf_dividas_updated_at BEFORE UPDATE ON public.cf_dividas
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
DROP TRIGGER IF EXISTS trg_cf_lanc_updated_at ON public.cf_lancamentos;
CREATE TRIGGER trg_cf_lanc_updated_at BEFORE UPDATE ON public.cf_lancamentos
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ── Lista de acesso ao Fluxo de Caixa (só Jackson e Fabio) ─────────────────
-- Decisão do usuário: a tela não é pra todo admin do portal, só pra essas
-- duas pessoas. A allowlist é uma TABELA que usuário logado NÃO escreve (sem
-- policy de INSERT/UPDATE/DELETE pra `authenticated`) — só o service_role /
-- SQL Editor adiciona gente. Assim ninguém se auto-libera via REST, nem um
-- admin do portal. Cada um só enxerga a PRÓPRIA linha (pra a tela saber se
-- deve mostrar o menu).
CREATE TABLE IF NOT EXISTS public.cf_access (
  user_id uuid PRIMARY KEY REFERENCES public.profiles (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.cf_access ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS cf_access_self_read ON public.cf_access;
CREATE POLICY cf_access_self_read ON public.cf_access FOR SELECT TO authenticated
  USING (user_id = (select auth.uid()));
-- (sem policy de escrita: INSERT/UPDATE/DELETE só por service_role / SQL Editor)

-- can_see_cashflow(): admin do portal E na allowlist. SECURITY DEFINER pra
-- ler cf_access sem depender da RLS de quem chama.
CREATE OR REPLACE FUNCTION public.can_see_cashflow()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT public.is_portal_admin()
     AND EXISTS (SELECT 1 FROM public.cf_access a WHERE a.user_id = auth.uid());
$$;

-- ── RLS das tabelas do fluxo de caixa: só quem can_see_cashflow() ──────────
ALTER TABLE public.cf_contas      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cf_categorias  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cf_dividas     ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cf_lancamentos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cf_contas_admin ON public.cf_contas;
CREATE POLICY cf_contas_admin ON public.cf_contas FOR ALL TO authenticated
  USING ((select public.can_see_cashflow())) WITH CHECK ((select public.can_see_cashflow()));

DROP POLICY IF EXISTS cf_categorias_admin ON public.cf_categorias;
CREATE POLICY cf_categorias_admin ON public.cf_categorias FOR ALL TO authenticated
  USING ((select public.can_see_cashflow())) WITH CHECK ((select public.can_see_cashflow()));

DROP POLICY IF EXISTS cf_dividas_admin ON public.cf_dividas;
CREATE POLICY cf_dividas_admin ON public.cf_dividas FOR ALL TO authenticated
  USING ((select public.can_see_cashflow())) WITH CHECK ((select public.can_see_cashflow()));

DROP POLICY IF EXISTS cf_lancamentos_admin ON public.cf_lancamentos;
CREATE POLICY cf_lancamentos_admin ON public.cf_lancamentos FOR ALL TO authenticated
  USING ((select public.can_see_cashflow())) WITH CHECK ((select public.can_see_cashflow()));

-- ── Seed de categorias comuns ──────────────────────────────────────────────
INSERT INTO public.cf_categorias (nome, tipo, ordem) VALUES
  ('Vendas',            'entrada', 1),
  ('Serviços',          'entrada', 2),
  ('Outras entradas',   'entrada', 3),
  ('Fornecedores',      'saida',   10),
  ('Folha / Salários',  'saida',   11),
  ('Impostos',          'saida',   12),
  ('Aluguel',           'saida',   13),
  ('Energia / Água',    'saida',   14),
  ('Telefone / Internet','saida',  15),
  ('Marketing',         'saida',   16),
  ('Empréstimos',       'saida',   17),
  ('Outras saídas',     'saida',   18)
ON CONFLICT (nome) DO NOTHING;

-- ── Acesso: libera APENAS Jackson e Fabio ──────────────────────────────────
-- Resolve pelo e-mail OU pelo @ (tag) no app. CONFIRME/AJUSTE os valores
-- abaixo com os dados reais do Jackson e do Fabio antes de rodar. Pode pôr
-- e-mail e @ dos dois — o que casar entra. Rodar de novo não duplica.
INSERT INTO public.cf_access (user_id)
SELECT id FROM public.profiles
WHERE lower(email) IN (
        'jackson.guerra@gmail.com'   -- Jackson
        -- , 'email-do-fabio@exemplo.com'   -- Fabio (descomente e preencha)
      )
   OR tag IN (
        -- '@jackson', '@fabio'   -- ou use os @ deles (sem alterar os de cima)
        ''
      )
ON CONFLICT (user_id) DO NOTHING;

-- ── Conferência (só leitura) ───────────────────────────────────────────────
--   SELECT
--     (SELECT count(*) FROM pg_tables WHERE schemaname='public'
--        AND tablename IN ('cf_contas','cf_categorias','cf_dividas','cf_lancamentos')) AS tabelas,
--     (SELECT count(*) FROM public.cf_categorias) AS categorias_seed,
--     (SELECT count(*) FROM public.cf_access)     AS pessoas_com_acesso;
-- Esperado: tabelas = 4, categorias_seed = 12, pessoas_com_acesso = 2.
-- Ver QUEM ficou com acesso:
--   SELECT p.name, p.tag, p.email FROM public.cf_access a
--     JOIN public.profiles p ON p.id = a.user_id;
