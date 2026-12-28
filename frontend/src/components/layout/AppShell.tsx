import { Outlet } from 'react-router-dom';
import { VoiceAssistant } from '@/components/voice/VoiceAssistant';

/** STUB — propriétaire : agent design-system (navigation, en-tête, bouton micro global). */
export function AppShell() {
  return (
    <div className="min-h-dvh">
      <main>
        <Outlet />
      </main>
      <VoiceAssistant />
    </div>
  );
}
