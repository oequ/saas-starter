/** Narrow column for inputs inside Gorecore SettingsCard. */
export const SETTINGS_FORM_FIELD_CLASS = 'max-w-[300px]';

/** Form / confirm dialogs — slightly narrower than default `sm:max-w-lg`. */
export const SETTINGS_DIALOG_CONTENT_CLASS = 'sm:max-w-[380px]';

/** Account dialogs fit narrow screens, including a landscape virtual keyboard. */
export const ACCOUNT_DIALOG_CONTENT_CLASS =
  `${SETTINGS_DIALOG_CONTENT_CLASS} max-h-[90dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-lg`;

export const SETTINGS_CARD_FOOTER_CLASS =
  'border-border text-foreground flex min-h-[57px] items-center gap-4 border-t py-3 text-sm leading-relaxed';
