import Link from "next/link";

/**
 * État vide standard : un message explicite plutôt qu'un tableau vide ou un
 * « 0 » qui laisse croire à une erreur, et un lien vers l'action utile.
 */
export function EmptyState({
  title,
  hint,
  href,
  action,
}: {
  title: string;
  hint?: string;
  href?: string;
  action?: string;
}) {
  return (
    <div className="empty-state" role="status">
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
      {href && action ? (
        <Link href={href} className="button secondary">
          {action}
        </Link>
      ) : null}
    </div>
  );
}
