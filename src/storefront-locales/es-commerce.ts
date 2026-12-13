import brand from "../server/installation.json" with { type: "json" };
import { documents } from "./es-documents";
import type { CommerceTranslations } from "@/domain/storefront-localization";

export default {
  words: {
    checkout: "Finalizar pedido",
    name: "Tu nombre",
    phone: "Teléfono",
    email: "Correo electrónico",
    organization: "Iglesia u organización",
    shipping: "Entrega",
    address: "Dirección de entrega",
    pickup: "Recoger en nuestra oficina",
    delivery: "Entrega por autobús o tuk-tuk",
    pickupHelp: "Te avisaremos cuando puedas recoger los libros en nuestra oficina.",
    deliveryHelp: "Nos pondremos en contacto contigo para coordinar la entrega.",
    notes: "Notas o instrucciones de entrega",
    person: "Pagar en persona",
    place: "Hacer pedido",
    payNow: "Pagar ahora",
    total: "Total",
    quantity: "Cantidad",
    remove: "Quitar",
    back: "Volver a los libros",
    unavailable: "No disponible por el momento",
    free: "Gratis",
    freeEbook: "Libro electrónico gratuito",
    getEbook: "Obtener el libro electrónico",
    status: "Estado del pedido",
    yourOrders: "Tus pedidos",
    viewOrder: "Ver pedido",
    refresh: "Comprobar el pago",
    print: "Imprimir comprobante",
    paid: "Pago confirmado",
    unpaid: "Pago pendiente",
    support: "Si tienes preguntas, contacta con la tienda e indica tu número de pedido.",
    continue: "Seguir comprando",
  },
  selection: {
    cart: {
      empty: "Tu carrito está vacío.",
      help: "Revisa los libros y las cantidades antes de hacer el pedido.",
    },
    favorites: {
      empty: "Aún no tienes favoritos.",
      help: "Guarda los libros que te gustan y haz el pedido cuando quieras.",
    },
  },
  copy: {
    ...documents,
    "Order now": "Hacer pedido ahora",
    "Donation per book": "Donación por libro",
    "Use standard donation": "Usar la donación habitual",
    "Donation checkout": "Pedido con donación",
    "Order your books with a donation. Choose how to receive your books and review the total below.":
      "Pide tus libros con una donación. Elige cómo recibirlos y revisa el total a continuación.",
    "Continue to donation": "Continuar a la donación",
    "Choose your books and quantities, then place an order with a donation.":
      "Elige los libros y las cantidades, y haz un pedido con una donación.",
    "Choose pickup or delivery when placing your order.": "Elige recogida o entrega al hacer el pedido.",
    "Donate now": "Donar ahora",
    "Donate in person": "Donar en persona",
    Donation: "Donación",
    "Donation method": "Forma de donación",
    "Make your donation securely through ABA PayWay.": "Haz tu donación de forma segura con ABA PayWay.",
    "Make your donation when collecting your books or as arranged with the shop.":
      "Haz tu donación al recoger los libros o según lo acordado con la tienda.",
    "We’ll save your order, then open ABA PayWay to complete your donation.":
      "Guardaremos tu pedido y abriremos ABA PayWay para completar la donación.",
    "Donation order summary": "Resumen del pedido con donación",
    "Book donation subtotal": "Subtotal de la donación por libros",
    "Donation total": "Total de la donación",
    "Donation received": "Donación recibida",
    "Donation pending": "Donación pendiente",
    "Thank you for your donation": "Gracias por tu donación",
    "Keep browsing": "Seguir viendo libros",
    "Donation receipt": "Comprobante de donación",
    "Order receipt": "Comprobante del pedido",
    "Donation invoice": "Factura de donación",
    Donor: "Donante",
    "Donation per item": "Donación por artículo",
    "Your donation has been received. Your receipt is attached.":
      "Hemos recibido tu donación. Adjuntamos el comprobante.",
    "No payment was required. Your receipt is attached.":
      "No se requirió ningún pago. Adjuntamos el comprobante.",
    "Thank you for your donation. Open your order for collection or delivery details.":
      "Gracias por tu donación. Abre tu pedido para consultar los detalles de recogida o entrega.",
    "Order received — donation pending": "Pedido recibido. Donación pendiente",
    "Order books with a donation. Choose office pickup or delivery at checkout.":
      "Pide libros con una donación. Elige recogida en la oficina o entrega al hacer el pedido.",
    "Please make your donation with the staff.": "Haz tu donación con el personal de la tienda.",
    [brand.site.copy.checkoutPhone.en]: brand.site.copy.checkoutPhone.es,
    [brand.site.copy.sponsorshipPhone.en]: brand.site.copy.sponsorshipPhone.es,
    "A selected book is now a free eBook. Open it to download, then remove it from this order.":
      "Uno de los libros seleccionados ahora es un libro electrónico gratuito. Ábrelo para descargarlo y quítalo del pedido.",
    "Your selection could not be saved. Enable browser storage and retry.":
      "No se pudo guardar tu selección. Habilita el almacenamiento del navegador y vuelve a intentarlo.",
    "Loading your books…": "Cargando tus libros…",
    "per book": "por libro",
    "Your selection": "Tu selección",
    "Requested subtotal": "Subtotal solicitado",
    "Books subtotal": "Subtotal de libros",
    "Calculating…": "Calculando…",
    "Pickup or delivery is selected at checkout.": "Elige recogida o entrega al finalizar el pedido.",
    "Request sponsorship for these books": "Solicitar ayuda para comprar estos libros",
    "Loading…": "Cargando…",
    "Your selected books": "Tus libros seleccionados",
    "Request sponsorship": "Solicitar ayuda para la compra",
    "Your details, delivery and a clear order summary.":
      "Indica tus datos, elige la entrega y revisa el pedido.",
    "Contact details": "Datos de contacto",
    "Email for your sponsorship decision": "Correo para recibir la respuesta a tu solicitud",
    "Include your house or building, street, and village / commune. Add a landmark if it helps the driver.":
      "Indica la casa o edificio, la calle y la localidad. Añade un punto de referencia si puede ayudar al repartidor.",
    "City / province": "Ciudad o provincia",
    "Notes / delivery instructions": "Notas o instrucciones de entrega",
    "Tell us about collection or delivery arrangements we should know.":
      "Indícanos cualquier detalle importante para la recogida o la entrega.",
    "Payment after approval": "Pago después de la aprobación",
    Payment: "Pago",
    "No payment at this step": "En este paso no se realiza ningún pago",
    "We will review your request and email the price we can offer. You must confirm that price before payment. Offers remain open for 30 days.":
      "Revisaremos tu solicitud y te enviaremos por correo el precio que podemos ofrecerte. Confirma el precio antes de pagar. La oferta es válida durante 30 días.",
    "Pay online in USD.": "Paga en línea en dólares estadounidenses.",
    "We are checking payment with your provider. Keep this page open.": "Estamos verificando el pago con tu proveedor. Mantén abierta esta página.",
    "Pay securely through ABA PayWay.": "Paga de forma segura con ABA PayWay.",
    "Pay when collecting your books or as arranged with the shop.":
      "Paga al recoger los libros o según lo acordado con la tienda.",
    "Submit sponsorship request": "Enviar solicitud de ayuda",
    "Confirm free order": "Confirmar pedido gratuito",
    "Save or close your sponsorship details above before continuing.":
      "Guarda o cierra tu solicitud de ayuda antes de continuar.",
    "Your order is saved first, then ABA PayWay opens to complete payment.":
      "Guardaremos tu pedido y luego se abrirá ABA PayWay para completar el pago.",
    "Order summary": "Resumen del pedido",
    books: "libros",
    "Request details not saved": "Solicitud pendiente de guardar",
    "Hide details": "Ocultar detalles",
    "View details": "Ver detalles",
    "Save request details to calculate your requested total. No payment now.":
      "Guarda la solicitud para calcular el total solicitado. En este momento no se requiere ningún pago.",
    Books: "Libros",
    "Requested total · subject to approval": "Total solicitado · sujeto a aprobación",
    "Use the complete private order link from your confirmation or email. If the connection failed, try again.":
      "Usa el enlace privado completo de tu confirmación o correo. Si falló la conexión, vuelve a intentarlo.",
    "Try again": "Volver a intentar",
    "Back to books": "Volver a los libros",
    "Receipt preview": "Vista previa del comprobante",
    "Print or save a copy using your browser’s Print or Share menu. If you opened this page inside another app, open it in Safari or Chrome to print.":
      "Imprime o guarda una copia con el menú Imprimir o Compartir de tu navegador. Si abriste esta página desde otra aplicación, ábrela en Safari o Chrome para imprimir.",
    "Refresh request": "Actualizar solicitud",
    "Refresh order": "Actualizar pedido",
    "Loading your order…": "Cargando tu pedido…",
    "Hide receipt": "Ocultar comprobante",
    "View receipt": "Ver comprobante",
    "Enable browser storage to check out.": "Habilita el almacenamiento del navegador para hacer el pedido.",
    "Unavailable book": "Libro no disponible",
    "Pickup location and contact": "Lugar de recogida y contacto",
    "Pick up at our office": "Recoge los libros en nuestra oficina",
    "Office hours": "Horario de atención",
    "Shop phone": "Teléfono de la tienda",
    "Get directions to the office": "Cómo llegar a la oficina",
    "Map to the shop office": "Mapa de la oficina",
    "Order confirmation and next steps": "Confirmación del pedido y próximos pasos",
    "This order was cancelled": "Este pedido fue cancelado",
    "A payment is recorded for this cancelled order. Please contact the shop so we can review it with you.":
      "Se registró un pago para este pedido cancelado. Contacta con la tienda para revisarlo.",
    "No collection or delivery is scheduled for this order.":
      "Este pedido no tiene recogida ni entrega programada.",
    "Your payment was refunded": "Se reembolsó tu pago",
    "Part of your payment was refunded": "Se reembolsó parte de tu pago",
    "The refund is recorded on this order. Please contact the shop about any remaining books or delivery arrangements.":
      "El reembolso se registró en este pedido. Contacta con la tienda si quedan libros o entregas pendientes.",
    "Payment received — your order needs review": "Recibimos el pago y debemos revisar tu pedido",
    "Your order needs review": "Debemos revisar tu pedido",
    "Please contact the shop and quote your order number before collecting books or arranging delivery.":
      "Antes de recoger los libros o coordinar la entrega, contacta con la tienda e indica tu número de pedido.",
    "Thank you — your order is confirmed": "Gracias. Tu pedido está confirmado",
    "Thank you — your payment is confirmed": "Gracias. Tu pago está confirmado",
    "Thank you — payment received": "Gracias. Recibimos tu pago",
    "Thank you — your order is saved": "Gracias. Hemos recibido tu pedido",
    "No payment is required for this order.": "No tienes que pagar por este pedido.",
    "ABA PayWay has confirmed your payment. Keep this order number for your records.":
      "ABA PayWay confirmó tu pago. Guarda el número de pedido.",
    "Your payment has been received. Keep this order number for your records.":
      "Recibimos tu pago. Guarda el número de pedido.",
    "Payment is not confirmed yet. If you have already paid, keep this page open while we check with ABA. It updates automatically.":
      "Aún no se ha confirmado el pago. Si ya pagaste, deja esta página abierta mientras consultamos con ABA. Se actualizará automáticamente.",
    "Payment is still due. Please arrange payment with the shop.":
      "El pago está pendiente. Coordínalo con la tienda.",
    "Please pay the staff to complete your purchase.":
      "Paga al personal de la tienda para completar la compra.",
    "Payment is still due. Please arrange payment with the shop before your books are sent.":
      "El pago está pendiente. Coordínalo con la tienda antes de que enviemos tus libros.",
    "Please pay when you collect your books at the office.":
      "Paga cuando recojas los libros en nuestra oficina.",
    "No physical collection or delivery is needed. Contact the shop if you need help with your order.":
      "No necesitas recoger el pedido ni solicitar una entrega. Contacta con la tienda si necesitas ayuda.",
    "Your books have been collected.": "Ya se recogieron tus libros.",
    "Your books have been delivered.": "Ya se entregaron tus libros.",
    "Your books have been sent. Contact the shop if you need help with the delivery.":
      "Ya enviamos tus libros. Contacta con la tienda si necesitas ayuda con la entrega.",
    "We will prepare your books and contact you to arrange bus or tuk-tuk delivery.":
      "Prepararemos tus libros y te contactaremos para coordinar la entrega por autobús o tuk-tuk.",
    "We will contact you to confirm payment and arrange bus or tuk-tuk delivery.":
      "Te contactaremos para confirmar el pago y coordinar la entrega por autobús o tuk-tuk.",
    "Please show this confirmation to the staff to collect your books.":
      "Muestra esta confirmación al personal para recoger tus libros.",
    "The staff will hand over your books after payment is confirmed.":
      "El personal te entregará los libros cuando se confirme el pago.",
    "Your books are ready for pickup. Bring your order number when you visit the office.":
      "Tus libros están listos. Trae tu número de pedido cuando vengas a la oficina.",
    "We will contact you when your books are ready for pickup. Please wait for that confirmation before visiting.":
      "Te avisaremos cuando tus libros estén listos. Espera la confirmación antes de venir.",
    "Not started": "Pendiente de preparar",
    Preparing: "En preparación",
    "Ready for pickup": "Listo para recoger",
    Dispatched: "Enviado",
    Collected: "Recogido",
    Delivered: "Entregado",
    "Payment pending": "Pago pendiente",
    Paid: "Pagado",
    Refunded: "Reembolsado",
    "Partially refunded": "Reembolsado en parte",
    "Orders placed in this browser. On another device, use the link in your order email.":
      "Pedidos hechos en este navegador. En otro dispositivo, usa el enlace del correo de confirmación.",
    "Loading your orders…": "Cargando tus pedidos…",
    "No orders from this browser yet.": "Aún no hay pedidos en este navegador.",
    Cancelled: "Cancelado",
    "Your order {reference} is waiting for payment.": "El pedido {reference} está pendiente de pago.",
    Required: "Obligatorio",
    "Enter a value for this field.": "Completa este campo.",
    "Enter an email address, like name@example.com.":
      brand.site.copy.spanishEmailExample,
    "Check the following details:": "Revisa los siguientes datos:",
    "Quantity controls": "Controles de cantidad",
    "Decrease quantity": "Reducir cantidad",
    "Increase quantity": "Aumentar cantidad",
    "Test payment provider": "Proveedor de pagos de prueba",
    "This simulates ABA outcomes without contacting a bank.":
      "Simula la respuesta de ABA sin contactar con un banco.",
    "Simulate approved payment": "Simular pago aprobado",
    "Simulate cancellation": "Simular cancelación",
  },
} satisfies CommerceTranslations;
