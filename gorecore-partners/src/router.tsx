import { useEffect, useState } from 'react';

export function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  return path;
}

export function navigate(to: string): void {
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

export function NavLink({
  to,
  children,
}: {
  to: string;
  children: string;
}) {
  const path = usePath();
  const active = path === to || (to !== '/' && path.startsWith(to));
  return (
    <a
      href={to}
      className={active ? 'active' : undefined}
      onClick={(e) => {
        e.preventDefault();
        navigate(to);
      }}
    >
      {children}
    </a>
  );
}
