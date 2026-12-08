import { getAuthContext } from '@/lib/auth-helpers';
import { redirect } from 'next/navigation';
import { BotAiAdmin } from '@/components/bot/BotAiAdmin';
import { BotAiOwner } from '@/components/bot/BotAiOwner';

export const metadata = { title: 'AI — WOORK' };

export default async function AiPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/login');
  return ctx.isSuperAdmin ? <BotAiAdmin /> : <BotAiOwner />;
}
