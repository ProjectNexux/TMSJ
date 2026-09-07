import { notFound } from "next/navigation";
import { getTrackingByToken } from "@/lib/tracking";
import { TrackingLive } from "./tracking-live";

export const dynamic = "force-dynamic";

/**
 * Suivi client public. Le premier rendu est fait côté serveur (rapide, sans
 * clé exposée) ; ensuite le composant client se rafraîchit seul via
 * /api/suivi/<token>, et s'arrête quand la livraison est terminée.
 */
export default async function TrackingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const t = await getTrackingByToken(token);
  if (!t) notFound();

  return (
    <main className="tracking-screen">
      <TrackingLive initial={t} token={token} />
    </main>
  );
}
