import { useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { IconButton, Input, type InputProps } from '@/components/ui';

/** Champ mot de passe avec bouton Afficher / Masquer (se câble dans un <Field>). */
export function PasswordInput(props: Omit<InputProps, 'type' | 'rightSlot' | 'leftIcon'>) {
  const [visible, setVisible] = useState(false);
  return (
    <Input
      {...props}
      type={visible ? 'text' : 'password'}
      leftIcon={<Lock />}
      rightSlot={
        <IconButton
          aria-label={visible ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          aria-pressed={visible}
          icon={visible ? <EyeOff /> : <Eye />}
          size="sm"
          onClick={() => setVisible((v) => !v)}
        />
      }
    />
  );
}
