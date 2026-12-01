// PushPrefs — ativação de notificações push NO TOPO da tela do sino
// (2026-12-01, pedido do usuário: "o sino em cima à direita — que tal a
// ativação de push ficar nele/dentro dele?"). Antes a ativação só vivia no
// ProfileFooter ("Empresa"), longe de onde a pessoa procura — a tela que o
// sino abre é o lugar natural pra ligar/desligar aviso.
//
// Reúne os DOIS caminhos já existentes, cada um com auto-esconde próprio:
//   - <NativePushOptIn>: só no app empacotado (plugin FCM/APNs);
//   - <PushOptIn>: só no navegador/PWA com Web Push (some na WebView).
// Na prática só UM aparece por aparelho; deslogado/sem suporte, os dois
// devolvem null e o wrapper some inteiro (`empty:hidden` — children null
// não geram nó no DOM, então o div fica :empty de verdade).

'use client';

import { PushOptIn } from '@/components/PushOptIn';
import { NativePushOptIn } from '@/components/NativePushOptIn';

export function PushPrefs() {
  return (
    <div className="space-y-2 mb-4 empty:hidden">
      <NativePushOptIn />
      <PushOptIn />
    </div>
  );
}
