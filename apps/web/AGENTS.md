# `apps/web` UI

Дизайн-система: shadcn/ui (Radix) + токены zinc/oklch в `src/styles.css`.

- Примитивы только в `src/components/ui/`. Каталог и запреты: корневой [DESIGN.md](../../DESIGN.md).
- Новый примитив: из этого каталога `npx shadcn@latest add <name>`, затем `@/` → relative.
- Не изобретать Button/Input/Dialog.
