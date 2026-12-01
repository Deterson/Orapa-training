/**
 * Page « Confidentialité », réservée à un compte connecté : la suppression du compte et de ses parties,
 * avec confirmation.
 */
import { t } from './strings';

/** Étape de la suppression du compte. */
export type DeletionStep = 'idle' | 'confirm' | 'busy' | 'error';

function deletionHtml(step: DeletionStep): string {
  const p = t.privacy;
  switch (step) {
    case 'confirm':
      return `<div class="confirm" role="alertdialog" aria-label="${p.confirmLabel}"><p>${p.confirm}</p>
        <div class="actions"><button type="button" class="danger" data-action="confirm-delete-account">${p.deleteConfirm}</button><button type="button" class="ghost" data-action="cancel-delete-account">${t.modal.cancel}</button></div></div>`;
    case 'busy':
      return `<p class="placeholder" role="status">${p.deleting}</p>`;
    case 'error':
      return `<p class="warning" role="alert">${p.deleteFailed}</p>
        <p><button type="button" class="ghost" data-action="ask-delete-account">${p.delete}</button></p>`;
    default:
      return `<p><button type="button" class="ghost danger" data-action="ask-delete-account">${p.delete}</button></p>`;
  }
}

export function privacyPage(step: DeletionStep): string {
  return `<article class="rules privacy">
    <h1>${t.privacy.title}</h1>
    ${deletionHtml(step)}
  </article>`;
}
