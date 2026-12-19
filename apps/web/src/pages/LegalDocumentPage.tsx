import { Link, useParams } from 'react-router-dom';

import { copy } from '../copy';

export type LegalId = 'terms' | 'privacy' | 'consent' | 'security' | 'cookies';

const DOCS: Record<
  LegalId,
  { title: string; updated: string; sections: readonly { heading: string; paragraphs: readonly string[] }[] }
> = {
  consent: copy.legal.consentDocument,
  terms: {
    title: 'Оферта',
    updated: '31 августа 2026',
    sections: [
      {
        heading: '1. Предмет',
        paragraphs: [
          'Этот репозиторий — исходный код SaaS-стартера. Используя демо или разворачивая копию, вы соглашаетесь с условиями, которые оператор вашей установки публикует для своей аудитории.',
          'Шаблон не является индивидуальной офертой Gorecore для конечных пользователей вашего продукта. Перед продакшеном замените текст на версию, согласованную с юристом.',
        ],
      },
      {
        heading: '2. Аккаунты',
        paragraphs: [
          'Вы отвечаете за сохранность учётных данных. Оператор может ограничить доступ при нарушении закона или угрозе другим арендаторам.',
        ],
      },
      {
        heading: '3. Ограничение ответственности',
        paragraphs: [
          'Программное обеспечение предоставляется «как есть», без гарантий. Косвенные убытки исключаются в пределах, допускаемых применимым правом.',
        ],
      },
    ],
  },
  privacy: {
    title: 'Политика обработки персональных данных',
    updated: '31 августа 2026',
    sections: [
      {
        heading: '1. Кто оператор',
        paragraphs: [
          'В демо и self-host установке оператором персональных данных являетесь вы (организация, которая развернула копию), а не авторы стартера. Мы не сертифицированы по 152-ФЗ и не оказываем услуги оператора ПДн «из коробки».',
        ],
      },
      {
        heading: '2. Какие данные',
        paragraphs: [
          'Типичный контур: email, имя, идентификаторы сессии, данные рабочего пространства и платёжные метаданные тарифа. Точный перечень обязан сформировать оператор вашей установки.',
        ],
      },
      {
        heading: '3. 152-ФЗ',
        paragraphs: [
          'Согласие на обработку в форме регистрации — шаблон. Локализация серверов, уведомление Роскомнадзора, поручения обработчикам и оценка рисков остаются на стороне оператора.',
        ],
      },
      {
        heading: '4. Права субъекта',
        paragraphs: [
          'Доступ, уточнение, удаление и отзыв согласия реализуются оператором. Запросы направляйте на контакт, который вы укажете в своей политике.',
        ],
      },
    ],
  },
  security: {
    title: 'Безопасность',
    updated: '31 августа 2026',
    sections: [
      {
        heading: 'Изоляция арендаторов',
        paragraphs: [
          'Миграции PostgreSQL включают Row Level Security. Маршруты UI не являются авторизацией: доступ проверяет база.',
        ],
      },
      {
        heading: 'Секреты',
        paragraphs: [
          'Ключ service_role не должен попадать в браузер. URL возврата ЮKassa ограничен allowlist (ALLOWED_REDIRECT_ORIGINS).',
        ],
      },
    ],
  },
  cookies: {
    title: 'Политика cookies',
    updated: '31 августа 2026',
    sections: [
      {
        heading: '1. Категории',
        paragraphs: [
          'Строго необходимые — сессия, безопасность, тема, выбор cookies. Аналитика и маркетинг по умолчанию выключены.',
        ],
      },
      {
        heading: '2. Хранение',
        paragraphs: [
          'Выбор сохраняется локально в браузере (gorecore-cookie-consent). Очистка данных сайта сбрасывает согласие.',
        ],
      },
    ],
  },
};

export function LegalDocumentPage() {
  const { docId } = useParams();
  const id = (docId ?? '') as LegalId;
  const doc = DOCS[id];
  if (!doc) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16">
        <p>Документ не найден.</p>
        <Link className="underline" to="/auth/login">
          {copy.legal.back}
        </Link>
      </div>
    );
  }
  return (
    <div className="bg-muted/30 h-full min-h-0 overflow-y-auto px-4 py-12">
      <article className="mx-auto max-w-2xl space-y-8">
        <Link className="text-muted-foreground text-sm underline" to="/auth/login">
          {copy.legal.back}
        </Link>
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">{doc.title}</h1>
          <p className="text-muted-foreground mt-2 text-sm">
            {copy.legal.lastUpdated} {doc.updated}
          </p>
        </div>
        {doc.sections.map((section) => (
          <section key={section.heading} className="space-y-3">
            <h2 className="text-xl font-semibold tracking-tight">{section.heading}</h2>
            {section.paragraphs.map((p) => (
              <p key={p} className="text-sm leading-6">
                {p}
              </p>
            ))}
          </section>
        ))}
        <nav className="text-muted-foreground flex flex-wrap gap-4 text-sm">
          <Link className="underline" to="/auth/terms">
            {copy.legal.terms}
          </Link>
          <Link className="underline" to="/auth/privacy">
            {copy.legal.privacy}
          </Link>
          <Link className="underline" to="/auth/consent">
            {copy.legal.consent}
          </Link>
          <Link className="underline" to="/auth/security">
            {copy.legal.security}
          </Link>
          <Link className="underline" to="/auth/cookies">
            {copy.legal.cookies}
          </Link>
        </nav>
      </article>
    </div>
  );
}
