/* Hallmark · genre: playful · theme: Hum · design-system: design.md · designed-as-app */
import LegalDoc from "../_components/LegalDoc";
import { loadSiteInfo, DEFAULT_SITE_INFO } from "@/lib/settings";
import { whatsappHref } from "@/lib/whatsapp";

export default async function RefundPolicyPage() {
  const siteInfo = await loadSiteInfo().catch(() => DEFAULT_SITE_INFO);
  const contactEmail = siteInfo.email || DEFAULT_SITE_INFO.email;
  const contactPhone = siteInfo.phone || DEFAULT_SITE_INFO.phone;

  return (
    <LegalDoc title="Refund policy" updated="November 12, 2026">
      <p>
        World of Physics (&quot;we,&quot; &quot;us,&quot; or &quot;our&quot;) is operated by
        Mr. Biman Dhawa. This Refund Policy applies to all purchases made on the platform,
        including formula sheet PDFs, bundles, and paid mock examinations.
      </p>

      <h2>1 · No Refunds</h2>
      <p>
        <strong>We do not issue refunds under any circumstances.</strong> Once a purchase is
        completed and the digital product (formula sheet, bundle, or examination attempt) has
        been delivered or made accessible, the transaction is final and non-refundable.
      </p>

      <h2>2 · Why No Refunds</h2>
      <p>
        All products sold on World of Physics are digital in nature. Formula sheets, bundles,
        and paid mock examinations are made available for immediate download or access upon
        successful payment. Because digital goods cannot be &quot;returned,&quot; we are unable
        to accept returns or issue refunds once delivery has taken place.
      </p>

      <h2>3 · Failed or Duplicate Payments</h2>
      <p>
        If a payment is deducted but the product is not delivered due to a technical issue,
        please contact us with your payment reference. We will verify the transaction and ensure
        the product is delivered to your account. This is a delivery resolution, not a refund.
      </p>

      <h2>4 · Chargebacks</h2>
      <p>
        Initiating a chargeback with your bank or payment provider for a completed purchase
        may result in suspension of your account and loss of access to previously purchased
        content, in addition to any fees imposed by the payment provider.
      </p>

      <h2>5 · Contact</h2>
      <p>
        For payment or delivery issues, contact us at{" "}
        <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
        {contactPhone ? (
          <>
            {" "}or message us on{" "}
            <a href={whatsappHref(contactPhone)} target="_blank" rel="noopener noreferrer">WhatsApp: {contactPhone}</a>
          </>
        ) : null}. We will do our best to resolve any delivery problem promptly.
      </p>
    </LegalDoc>
  );
}
