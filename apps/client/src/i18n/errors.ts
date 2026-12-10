import type { Lang } from './index.ts';

/**
 * Messages of the API and of the register's own checks come in Kreyòl with a stable code
 * (apps/api: AppError; pos/operations.ts: CheckoutError). French by code; a code missing here
 * keeps the Kreyòl message.
 */
const fr: Record<string, string> = {
  ACCOUNT_DISABLED: 'Ce compte est désactivé.',
  ACCOUNT_LOCKED: "Compte bloqué après trop d'échecs. Réessayez dans {minutes} min.",
  ACTOR_INVALID: "L'utilisateur qui a fait cette action n'existe pas ou n'est pas actif.",
  BARCODE_TAKEN: 'Ce code-barres est déjà utilisé.',
  CATEGORY_EXISTS: 'Cette catégorie existe déjà.',
  CATEGORY_NOT_FOUND: "La catégorie n'existe pas.",
  CONFLICT: 'Cette donnée existe déjà.',
  CUSTOMER_HAS_BALANCE: "Le solde de ce client n'est pas à zéro. Réglez son crédit à la caisse avant de le supprimer.",
  CUSTOMER_NOT_FOUND: "Le client n'existe pas.",
  CUSTOMER_REQUIRED: 'Il faut choisir un client pour un crédit.',
  DEVICE_DISABLED: "Cet appareil n'est pas enregistré ou n'est pas actif.",
  DEVICE_NOT_CONFIGURED: "L'appareil n'est pas configuré.",
  DEVICE_NOT_FOUND: "L'appareil n'existe pas.",
  DEVICE_REQUIRED: 'Cette action doit se faire sur une caisse enregistrée.',
  DEVICE_SESSION_OPEN: 'Cette caisse est encore ouverte. Fermez-la et laissez-la se synchroniser avant de la supprimer.',
  DEVICE_TOKEN_REQUIRED: "L'appareil doit se reconnecter.",
  DISCOUNT_NOT_ALLOWED: 'Cette remise dépasse votre limite ; un gérant doit l’autoriser.',
  DISCOUNT_TOO_HIGH: 'La remise dépasse le montant de la vente.',
  DUPLICATE_ITEM: 'Une ligne apparaît plusieurs fois dans le retour.',
  DUPLICATE_PRODUCT: "Un produit apparaît plusieurs fois dans l'inventaire.",
  EMAIL_TAKEN: 'Un autre utilisateur a déjà cet e-mail.',
  EMPTY_CART: 'Le panier est vide.',
  EMPTY_REFUND: 'Choisissez au moins un article.',
  FORBIDDEN: "Vous n'avez pas le droit de faire cette action.",
  IMPORT_CONFLICT: "Quelqu'un d'autre a modifié les produits en même temps : réessayez.",
  INTERNAL_ERROR: 'Erreur du serveur.',
  INVALID_AMOUNT: "Le montant n'est pas correct.",
  INVALID_CREDENTIALS: 'E-mail ou mot de passe incorrect.',
  INVALID_DATE: "La date de fermeture ne peut pas précéder l'ouverture.",
  INVALID_DEVICE_CREDENTIALS: 'Le serveur ne reconnaît pas cet appareil.',
  INVALID_QTY: 'La quantité doit être supérieure à 0.',
  INVALID_REFRESH_TOKEN: 'Session terminée. Reconnectez-vous.',
  INVALID_TAX_RATE: 'Le taux de taxe est invalide.',
  INVALID_TIMEZONE: "Ce fuseau horaire n'existe pas.",
  INVENTORY_NOT_FOUND: "L'inventaire n'existe pas.",
  LAST_ADMIN: 'Il faut au moins un administrateur actif.',
  NO_OPEN_SESSION: 'Aucune caisse ouverte.',
  NO_RESULT: "Le serveur n'a pas répondu pour cette opération.",
  PAYMENT_INCOMPLETE: "Le paiement n'est pas complet.",
  PAYMENT_INVALID: 'Les paiements ne sont pas corrects.',
  PREFIX_TAKEN: 'Un autre appareil a déjà ce préfixe.',
  PRODUCT_EXISTS: 'Ce produit existe déjà.',
  PRODUCT_IN_DRAFT: "Ce produit est dans un bon d'achat pas encore reçu. Retirez-le du bon d'abord.",
  PRODUCT_NOT_FOUND: "Un produit n'existe pas.",
  PURCHASE_EXISTS: "Ce bon d'achat existe déjà.",
  PURCHASE_ITEM_NOT_FOUND: "Une ligne ne fait pas partie de ce bon d'achat.",
  PURCHASE_NOT_DRAFT: "Le bon d'achat n'est plus un brouillon.",
  PURCHASE_NOT_FOUND: "Le bon d'achat n'existe pas.",
  PURCHASE_RECEIVED: 'La marchandise de ce bon est déjà en stock : il ne peut plus être supprimé.',
  RATE_LIMITED: 'Trop de demandes ; patientez un moment puis réessayez.',
  REASON_REQUIRED: 'Indiquez la raison du retour.',
  REFERENCE_ERROR: "Cette donnée est liée à une autre qui n'existe pas ou qui est utilisée.",
  REFUND_EXISTS: 'Ce retour existe déjà pour une autre vente.',
  REFUND_QTY_EXCEEDED: 'La quantité retournée dépasse ce qui reste.',
  SALE_HAS_REFUNDS: 'Cette vente a déjà des retours ; elle ne peut plus être annulée.',
  SALE_ITEM_NOT_FOUND: 'Une ligne ne fait pas partie de cette vente.',
  SALE_NOT_FOUND: "La vente n'existe pas.",
  SALE_NUMBER_TAKEN: 'Ce numéro de vente est déjà utilisé par une autre vente.',
  SALE_VOIDED: 'Cette vente est annulée.',
  SELF_DELETE: 'Vous ne pouvez pas supprimer votre propre compte.',
  SESSION_ALREADY_OPEN: 'Une caisse est déjà ouverte sur cet appareil.',
  SESSION_CLOSED: 'Cette caisse est déjà fermée.',
  SESSION_DEVICE_MISMATCH: "Cette session de caisse n'appartient pas à cet appareil.",
  SESSION_EXPIRED: 'Session terminée. Saisissez à nouveau votre mot de passe.',
  SESSION_NOT_FOUND: "La session de caisse n'existe pas.",
  SESSION_REQUIRED: "Il faut une caisse ouverte sur cet appareil pour l'argent liquide.",
  SKU_TAKEN: 'Ce SKU est déjà utilisé.',
  STOCK_INSUFFICIENT: 'Stock insuffisant pour ce produit.',
  SUPPLIER_IN_DRAFT: "Ce fournisseur a un bon d'achat pas encore reçu. Recevez-le ou supprimez-le d'abord.",
  SUPPLIER_NOT_FOUND: "Le fournisseur n'existe pas.",
  TOTALS_MISMATCH: 'Le total de la vente ne correspond pas au calcul du serveur.',
  UNAUTHORIZED: "Vous n'êtes pas connecté ou la session a expiré.",
  USER_NOT_FOUND: "L'utilisateur n'existe pas.",
  USER_SESSION_OPEN: 'Cette personne a une caisse ouverte. Fermez-la avant de supprimer le compte.',
  VALIDATION_ERROR: 'Les données ne sont pas valides.',
};

export interface CodedError {
  code?: string;
  message: string;
  details?: unknown;
}

/** The message of a coded error in the language of the screen. */
export function codedMessage(lang: Lang, err: CodedError): string {
  const template = lang === 'fr' && err.code ? fr[err.code] : undefined;
  if (!template) return err.message;
  const vars = (err.details ?? {}) as Record<string, unknown>;
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? '?'));
}

export const FRENCH_ERROR_CODES: ReadonlySet<string> = new Set(Object.keys(fr));
