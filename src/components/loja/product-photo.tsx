import { photoUrl } from "@/lib/online-store";

interface ProductPhotoProps {
  id: string;
  alt: string;
  sizes: string;
  /** Foto acima da dobra: carrega na frente das outras. */
  priority?: boolean;
}

/** As fotos já saem do servidor em WebP nos dois tamanhos usados, sem gastar a otimização de imagens da Vercel. */
export function ProductPhoto({ id, alt, sizes, priority = false }: ProductPhotoProps): React.JSX.Element {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={photoUrl(id)} srcSet={`${photoUrl(id, "p")} 480w, ${photoUrl(id)} 1080w`} sizes={sizes} alt={alt} width={1080} height={1350}
      loading={priority ? "eager" : "lazy"} fetchPriority={priority ? "high" : "auto"} decoding="async" />
  );
}
