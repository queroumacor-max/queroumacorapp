// TopNav — navbar superior escura espelhando o vanilla (index.html linha
// ~227 + styles.css `.top-nav`). Fundo ink, logo Quero[Uma]Cor com
// "Uma" laranja, badge PRO/GRÁTIS à direita + sino de avisos com contador.
//
// O badge agora é derivado do profile do user (via useProfile):
//   - profile.is_admin || profile.portal_access → "ADMIN"
//   - profile.is_pro                              → "PRO"
//   - caso contrário                              → "GRÁTIS"
// Antes era prop default 'GRÁTIS' que ninguém sobrescrevia — sempre
// aparecia GRÁTIS mesmo pra user PRO no banco.
'use client';

import Link from 'next/link';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/components/AuthProvider';
import { useProfile } from '@/lib/hooks/useProfile';
import { useUnreadNotificationCount } from '@/lib/hooks/useUnreadNotificationCount';
import { usePolicyUser } from '@/lib/hooks/usePolicyUser';
import { situacaoDoPlano, type Plano } from '@/lib/billingBalance';
import { useBillingBalance } from '@/lib/hooks/useBillingBalance';

import { useSyncExternalStore } from 'react';
import { isPurchasesAvailable } from '@/lib/native';
import { abrirPaywall } from '@/lib/paywallEvents';

const semAssinatura = () => () => {};

const ROTULO_DO_PLANO: Record<Plano, 'GRÁTIS' | 'PRO' | 'ADMIN'> = { admin: 'ADMIN', pro: 'PRO', gratis: 'GRÁTIS' };

// Telas-raiz (as 5 abas da BottomNav): nelas não há "de onde voltar".
// Nas DEMAIS, o TopNav ganha um ← — importante no app Android, onde o
// botão voltar nativo do wrapper fecha o app em vez de navegar.
const ROOT_PATHS = new Set(['/', '/feed', '/search', '/loja', '/chat', '/perfil']);

interface TopNavProps {
  /** Override do badge — usado em telas onde a regra de derivação não
   *  bate (ex.: preview de admin como se fosse usuário comum). Sem
   *  passar, o badge é computado do profile. */
  proStatus?: 'GRÁTIS' | 'PRO' | 'ADMIN';
}

export function TopNav({ proStatus }: TopNavProps) {
  const { user } = useAuth();
  const { profile, loading: profileLoading } = useProfile();
  const unreadNotif = useUnreadNotificationCount();
  const router = useRouter();
  const pathname = usePathname();
  const showBack = !!pathname && !ROOT_PATHS.has(pathname);

  function handleBack() {
    // Sem histórico (deep-link, app recém-aberto nessa tela), volta pro
    // feed em vez de não fazer nada.
    if (typeof window !== 'undefined' && window.history.length > 1) router.back();
    else router.push('/feed');
  }

  // Derivação automática se o caller não passou proStatus.
  //
  // A1 (01/09/2026) — ESTA DERIVAÇÃO ERA UMA SEGUNDA FONTE DE VERDADE.
  // O selo dizia PRO com `is_pro=true` sozinho, enquanto quem realmente
  // destranca as ferramentas (`canSeeProFeature`, usado em Agenda, CRM,
  // Anotações…) exige `is_pro=true` E data futura quando há data. Como
  // NADA limpa `is_pro` no vencimento — não há cron nem trigger pra isso,
  // e o portal ativa PRO gravando `is_pro=true` + expiração —, o estado
  // "is_pro=true com data vencida" é permanente. Nele a pessoa via PRO na
  // barra de cima e levava "Esta função é exclusiva do Plano PRO" ao tocar
  // em qualquer ferramenta. Pagou, o app dizia que era PRO, e nada abria.
  //
  // Agora o selo pergunta às MESMAS funções que trancam a porta.
  const policyUser = usePolicyUser();
  // Assinatura da loja e conta da equipe moram no saldo (billing_balance);
  // o selo e a tela de compra leem a MESMA situacaoDoPlano.
  const saldo = useBillingBalance();
  // No app instalado (plugin de compras presente), quem é GRÁTIS toca no
  // selo e já vê as opções de compra — sem passar pela /pro e pelo botão
  // "Assinar o PRO" (pedido do usuário, 29/10/2026). No site não há compra,
  // então o selo segue levando pra /pro, que explica como assinar.
  const comprasNoApp = useSyncExternalStore(semAssinatura, isPurchasesAvailable, () => false);

  // Durante o loading (profile ainda não chegou do banco/cache), mostra
  // '···' em vez de cair pra 'GRÁTIS' default — evita flash falso pra admin/PRO
  // recém-logado. cache persistence resolve a maioria dos casos (hidratação
  // síncrona), mas no primeiro login esse fallback é a rede mostrando trabalho.
  const computed: 'GRÁTIS' | 'PRO' | 'ADMIN' | '···' =
    profileLoading && !profile
      ? '···'
      : ROTULO_DO_PLANO[situacaoDoPlano(policyUser, saldo.data ?? null).plano];

  const badge = proStatus ?? computed;

  return (
    <header
      role="banner"
      className="sticky top-0 z-50 flex items-center justify-between gap-2.5 bg-[color:var(--color-ink-fixed)] px-3.5 min-h-14"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'max(14px, env(safe-area-inset-left))',
        paddingRight: 'max(14px, env(safe-area-inset-right))',
      }}
    >
      {showBack ? (
        <button
          type="button"
          onClick={handleBack}
          aria-label="Voltar"
          className="flex items-center justify-center flex-shrink-0 text-[color:var(--color-white-fixed)]"
          style={{
            width: 36,
            height: 36,
            marginRight: -6,
            background: 'rgba(255,255,255,.08)',
            border: 'none',
            borderRadius: 10,
            cursor: 'pointer',
            fontSize: 18,
            lineHeight: 1,
          }}
        >
          ←
        </button>
      ) : null}
      <Link
        href={user ? '/feed' : '/'}
        // A logo é quem cede espaço (06/11, print do /notificacoes: seta de
        // voltar + selo ADMIN empurravam o SINO pra fora da tela). O link
        // ocupa a sobra (flex-1/min-w-0) e é um container: `.topnav-logo-txt`
        // (globals.css) encolhe a fonte pela largura disponível em vez de
        // cortar o texto. Sino e selo nunca encolhem.
        className="topnav-logo flex-1 min-w-0 overflow-hidden text-[color:var(--color-white-fixed)] font-extrabold tracking-tight whitespace-nowrap"
        style={{ fontFamily: 'var(--font-display)', letterSpacing: '-0.5px' }}
        aria-label="Ir para o início"
      >
        <span className="topnav-logo-txt">
          Quero<span className="text-[color:var(--color-p1)]">Uma</span>Cor
        </span>
      </Link>

      <div className="flex items-center gap-1.5 shrink-0">
        {!user ? (
          // Modo visitante: botão de login no lugar do badge + chat.
          <Link
            href="/login"
            className="text-sm font-extrabold px-4 py-1.5 rounded-full text-[color:var(--color-white-fixed)] whitespace-nowrap"
            style={{ background: 'var(--color-p1-button)', fontFamily: 'var(--font-display)' }}
            aria-label="Entrar ou cadastrar"
          >
            Entrar
          </Link>
        ) : (
          <>
        <Link
          href="/pro"
          data-tour="nav-plano"
          className="flex items-center whitespace-nowrap text-xs font-extrabold px-2.5 py-1.5 rounded-full bg-[color:color-mix(in_srgb,var(--color-white-fixed)_15%,transparent)] text-[color:var(--color-white-fixed)] tracking-wider cursor-pointer border-none"
          style={{ fontFamily: 'var(--font-display)' }}
          aria-label={badge === 'GRÁTIS' && comprasNoApp ? 'Ver planos e pacotes' : 'Ver plano PRO'}
          onClick={(e) => {
            if (badge === 'GRÁTIS' && comprasNoApp) {
              e.preventDefault();
              abrirPaywall('planos');
            }
          }}
        >
          {badge}
        </Link>

        {/* Sino de avisos (subiu da BottomNav em 04/11/2026; Mensagens
            desceu pro lugar dele lá embaixo). Ganhou rótulo "Avisos" embaixo
            do ícone (01/12/2026, pedido do usuário) pra ficar nomeado como os
            botões do menu de baixo — era o único ícone de navegação sem nome.
            "Avisos" (não "Notificações") porque é o termo que o app já usa pro
            sino e cabe na barra de cima apertada; o badge agora ancora no
            ícone, não na coluna. */}
        <Link
          href="/notificacoes"
          data-tour="nav-notif"
          aria-label={
            unreadNotif > 0 ? `Avisos (${unreadNotif} não lidos)` : 'Avisos'
          }
          className="shrink-0 flex flex-col items-center justify-center gap-0.5 w-12 text-[color:var(--color-white-fixed)]"
        >
          <span className="relative flex items-center justify-center w-6 h-6">
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              stroke="currentColor"
              strokeWidth="1.8"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
            {unreadNotif > 0 && (
              <span
                className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full flex items-center justify-center text-[10px] font-bold text-[color:var(--color-white-fixed)]"
                style={{
                  background: 'var(--color-p4)',
                  border: '2px solid var(--color-ink-fixed)',
                  lineHeight: 1,
                }}
              >
                {unreadNotif > 99 ? '99+' : unreadNotif}
              </span>
            )}
          </span>
          <span className="text-[9px] font-semibold leading-none" aria-hidden="true">
            Avisos
          </span>
        </Link>
          </>
        )}
      </div>
    </header>
  );
}
