'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useSessionUser } from '@/components/AppShell';

export interface ClassOption {
  id: string;
  title: string;
}

/** A trainer's running classes, to put students in. Empty for admins (they have no classes). */
export function useOpenClasses(): { isTrainer: boolean; classes: ClassOption[] } {
  const isTrainer = useSessionUser()?.role === 'TRAINER';
  const [classes, setClasses] = useState<ClassOption[]>([]);
  useEffect(() => {
    if (!isTrainer) return;
    api<{ id: string; title: string; isActive: boolean }[]>('/series')
      .then((all) => setClasses(all.filter((c) => c.isActive).map(({ id, title }) => ({ id, title }))))
      .catch(() => setClasses([]));
  }, [isTrainer]);
  return { isTrainer, classes };
}
