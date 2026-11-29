import { useCallback, useEffect, useState } from 'react';
import { findTool, firstTool } from '../tools/registry';

const HASH_PREFIX = '#/tool/';

function readToolIdFromHash(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith(HASH_PREFIX)) return null;
  return decodeURIComponent(hash.slice(HASH_PREFIX.length));
}

/** 极简 hash 路由：#/tool/<id>，非法 id 回退到首个工具。 */
export function useToolRoute(): [string, (id: string) => void] {
  const initial = resolveInitialToolId();
  const [toolId, setToolId] = useState(initial);

  useEffect(() => {
    const onHashChange = () => {
      const next = resolveToolId(readToolIdFromHash());
      setToolId(next);
      replaceHash(next);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const navigate = useCallback((id: string) => {
    const next = resolveToolId(id);
    setToolId(next);
    replaceHash(next);
  }, []);

  return [toolId, navigate];
}

function resolveInitialToolId(): string {
  const fromHash = resolveToolId(readToolIdFromHash());
  return fromHash;
}

function resolveToolId(candidate: string | null): string {
  const found = findTool(candidate);
  if (found) return found.id;
  return firstTool()?.id ?? '';
}

function replaceHash(id: string): void {
  const target = `${HASH_PREFIX}${encodeURIComponent(id)}`;
  if (window.location.hash !== target) {
    window.history.replaceState(null, '', target);
  }
}
