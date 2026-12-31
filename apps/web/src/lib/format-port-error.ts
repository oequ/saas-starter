import type { PortError } from '@gorecore/ports';

import { copy } from '../copy';

const REASON_COPY: Record<string, string> = {
  accountSecurityUnavailable: copy.account.accountUnavailable,
  accountSecurityNotInstalled: copy.account.accountNotInstalled,
  secondFactorRequired: copy.account.accountVerify,
  authenticatorCodeInvalid: copy.account.setupInvalid,
  authenticatorNameTaken: copy.account.setupNameTaken,
  authenticatorNameInvalid: copy.account.setupNameInvalid,
  sessionRevokeFailed: copy.account.sessionsFailed,
  emailOtpInvalid: copy.auth.emailOtpInvalid,
  emailOtpFailed: copy.auth.emailOtpFailed,
  emailOtpUnavailable: copy.auth.emailOtpUnavailable,
  notSignedIn: 'Войдите, чтобы продолжить.',
  invalidCredentials: 'Неверный email или пароль.',
  termsRequired:
    'Примите условия оферты и согласитесь на обработку персональных данных.',
  passwordRecoveryInactive: 'Запросите новую ссылку для смены пароля.',
  passwordTooShort: 'Пароль должен содержать не менее 8 символов.',
  emailExists: 'Аккаунт с этим email уже существует.',
  orgNotFound: 'Рабочее пространство не найдено.',
  invalidInviteEmail: 'Введите корректный email.',
  inviteConflict: 'Этот email уже добавлен или приглашён.',
  seatsExhausted:
    'Мест на тарифе не осталось. Измените тариф, чтобы добавить участника.',
  memberNotFound: 'Участник не найден.',
  invitationNotFound: 'Приглашение не найдено или уже отозвано.',
  ownerCannotRemove: 'Владельца рабочего пространства нельзя удалить.',
  ownerRoleCannotChange: 'Роль владельца рабочего пространства нельзя изменить.',
  invalidMemberRole: 'Выберите роль Участник или Администратор.',
  apiKeyNameRequired: 'Введите имя ключа.',
  apiKeyNotFound: 'Ключ не найден или уже отозван.',
  workspaceNameInvalid: 'Название должно содержать от 2 до 64 символов.',
  workspaceSlugInvalid:
    'Адрес должен содержать от 2 до 48 символов и может включать только строчные латинские буквы, цифры и дефис.',
  workspaceSlugTaken: 'Этот адрес уже занят.',
  emailConfirmationRequired:
    'Подтвердите email, прежде чем войти.',
  emailConfirmationOtpInvalid: 'Код подтверждения неверен или истёк.',
  emailConfirmationLinkExpired:
    'Ссылка подтверждения недействительна или истекла.',
  emailConfirmationUnavailable:
    'Не удалось найти ожидающее подтверждение. Запросите новое письмо.',
  pendingEmailChangeInvalid: 'Проверьте новый email и пароль.',
  pendingEmailChangeUnauthorized:
    'Не удалось подтвердить текущую регистрацию. Проверьте пароль.',
  pendingEmailChangeFailed:
    'Не удалось обновить email. Попробуйте ещё раз.',
  rateLimited: 'Слишком много попыток. Попробуйте позже.',
  authFailed: 'Не удалось войти. Попробуйте ещё раз.',
  forbidden: 'Недостаточно прав для этого действия.',
  billingDowngradeOnly: 'Переход на бесплатный тариф выполняется отдельно.',
  billingUnconfirmed: copy.billing.unconfirmed,
  billingRefreshFailed: copy.billing.refreshFailed,
  billingPending: copy.billing.pending,
  billingCanceled: copy.billing.canceled,
  billingReferenceMissing: copy.billing.referenceMissing,
  billingReviewRequired: copy.billing.reviewRequired,
  checkoutMissingUrl: 'Не удалось получить ссылку на оплату.',
  billingCancelNotSupported:
    'Отмена тарифа через ЮKassa пока не поддерживается.',
  billingPortalNotSupported:
    'Карту вы вводите на защищённой стороне банка. В приложении данные карты не хранятся.',
  billingUseCheckout: 'Измените тариф через оплату в ЮKassa.',
  billingSeatSyncNotSupported: 'Количество мест зависит от выбранного тарифа.',
};

const CODE_COPY: Record<string, string> = {
  UNAUTHENTICATED: 'Войдите, чтобы продолжить.',
  FORBIDDEN: 'Недостаточно прав для этого действия.',
  NOT_FOUND: 'Ресурс не найден.',
  VALIDATION: 'Проверьте данные и попробуйте ещё раз.',
  CONFLICT: 'Не удалось выполнить действие из-за текущих данных.',
  SEATS_EXHAUSTED: 'На тарифе не осталось мест.',
  RATE_LIMITED: 'Достигнут лимит тарифа.',
  UNAVAILABLE: 'Сервис временно недоступен. Попробуйте позже.',
  UNKNOWN: 'Что-то пошло не так. Попробуйте ещё раз.',
};

export function formatPortError(error: PortError): string {
  if (error.reason && REASON_COPY[error.reason]) {
    return REASON_COPY[error.reason];
  }
  if (CODE_COPY[error.code]) {
    return CODE_COPY[error.code];
  }
  return error.message.trim() || error.code;
}

const REGISTER_REASON_COPY = new Set([
  'emailExists',
  'passwordTooShort',
  'termsRequired',
  'rateLimited',
  'notSignedIn',
]);

export function formatRegisterPortError(error: PortError): string {
  if (error.reason && REGISTER_REASON_COPY.has(error.reason)) {
    return formatPortError(error);
  }
  if (error.code === 'UNAUTHENTICATED' || error.code === 'VALIDATION') {
    return formatPortError(error);
  }
  if (error.code === 'RATE_LIMITED') {
    return REASON_COPY.rateLimited;
  }
  return copy.auth.registerFailed;
}
