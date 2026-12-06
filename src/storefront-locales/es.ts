import brand from "@/server/installation.json";
import commerce from "./es-commerce";
import type { StorefrontTranslation } from "@/domain/storefront-localization";

export default {
  label: "Español",
  direction: "ltr",
  localizedDocuments: true,
  channel: "en",
  messages: {
    home: "Inicio",
    languages: "Idiomas",
    skip: "Saltar al contenido",
    headline: brand.site.copy.headline.es,
    intro: brand.site.copy.intro.es,
    catalog: "Libros",
    search: "Buscar por título, autor o ISBN",
    searchButton: "Buscar",
    noResults: "No encontramos libros.",
    all: "Ver todos los libros",
    details: "Acerca de este libro",
    unavailable: "No disponible por el momento",
    available: "Disponible",
    free: "Gratis",
    access: "Leer o descargar",
    original: "Ver recursos y opciones en el catálogo original",
    cart: { name: "Carrito", add: "Añadir al carrito", remove: "Quitar del carrito" },
    favorites: { name: "Favoritos", add: "Guardar en favoritos", remove: "Quitar de favoritos" },
    storageError:
      "No se pudo guardar el libro. Habilita el almacenamiento del navegador y vuelve a intentarlo.",
    beta: "Tienda de prueba · Solo pedidos de prueba",
    pages: "Información",
  },
  commerce,
  books: {},
  pages: {
    "como-comprar": {
      title: "Cómo comprar",
      paragraphs: [
        "Busca un libro y guárdalo desde su ficha. Revisa tu selección antes de hacer el pedido.",
        "Puedes recoger tus libros en nuestra oficina o solicitar la entrega durante el pedido.",
      ],
    },
  },
} satisfies StorefrontTranslation;
