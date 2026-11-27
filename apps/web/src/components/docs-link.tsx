import { docsUrl } from "@/lib/docs-url";

/** One-way link from the app into the public GitHub Pages docs site. */
export function DocsLink(props: {
  path?: string;
  className?: string;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <a
      className={props.className}
      href={docsUrl(props.path ?? "")}
      rel="noopener noreferrer"
      title={props.title}
    >
      {props.children}
    </a>
  );
}
