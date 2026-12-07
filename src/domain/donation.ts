import { commerceText, type CommerceLocale } from "./storefront-localization";
import type { Locale } from "./types";

const copy = {
  orderNow: ["Order now", "បញ្ជាទុកឥឡូវ"],
  perBook: ["Donation per book", "ប្រាក់បរិច្ចាគក្នុងមួយក្បាល"],
  regularAmount: ["Use standard donation", "ប្រើប្រាក់បរិច្ចាគតាមចំនួនកំណត់"],
  checkout: ["Donation checkout", "បញ្ជាទិញដោយបរិច្ចាគ"],
  checkoutIntro: [
    "Order your books with a donation. Choose how to receive your books and review the total below.",
    "បញ្ជាទិញសៀវភៅដោយបរិច្ចាគ។ សូមជ្រើសរើសរបៀបទទួលសៀវភៅ និងពិនិត្យចំនួនសរុបខាងក្រោម។",
  ],
  continue: ["Continue to donation", "បន្តទៅការបរិច្ចាគ"],
  selectionHelp: [
    "Choose your books and quantities, then place an order with a donation.",
    "ជ្រើសរើសសៀវភៅ និងចំនួន រួចបញ្ជាទិញដោយបរិច្ចាគ។",
  ],
  collectionHelp: [
    "Choose pickup or delivery when placing your order.",
    "ជ្រើសរើសការមកយក ឬការដឹកជញ្ជូននៅពេលបញ្ជាទិញ។",
  ],
  donateNow: ["Donate now", "បរិច្ចាគឥឡូវនេះ"],
  donateInPerson: ["Donate in person", "បរិច្ចាគដោយផ្ទាល់"],
  donation: ["Donation", "ការបរិច្ចាគ"],
  method: ["Donation method", "វិធីបរិច្ចាគ"],
  bankHelp: [
    "Make your donation securely through ABA PayWay.",
    "បរិច្ចាគដោយសុវត្ថិភាពតាម ABA PayWay។",
  ],
  inPersonHelp: [
    "Make your donation when collecting your books or as arranged with the shop.",
    "បរិច្ចាគពេលមកយកសៀវភៅ ឬតាមការរៀបចំជាមួយហាង។",
  ],
  bankNext: [
    "We’ll save your order, then open ABA PayWay to complete your donation.",
    "យើងនឹងរក្សាទុកការបញ្ជាទិញ រួចបើក ABA PayWay ដើម្បីបញ្ចប់ការបរិច្ចាគ។",
  ],
  summary: ["Donation order summary", "សេចក្តីសង្ខេបការបញ្ជាទិញដោយបរិច្ចាគ"],
  booksSubtotal: ["Book donation subtotal", "ប្រាក់បរិច្ចាគសរុបសម្រាប់សៀវភៅ"],
  total: ["Donation total", "ប្រាក់បរិច្ចាគសរុប"],
  received: ["Donation received", "បានទទួលការបរិច្ចាគ"],
  pending: ["Donation pending", "កំពុងរង់ចាំការបរិច្ចាគ"],
  thankYou: ["Thank you for your donation", "សូមអរគុណសម្រាប់ការបរិច្ចាគរបស់អ្នក"],
  browse: ["Keep browsing", "បន្តមើលសៀវភៅ"],
  receipt: ["Donation receipt", "បង្កាន់ដៃបរិច្ចាគ"],
  freeReceipt: ["Order receipt", "បង្កាន់ដៃការបញ្ជាទិញ"],
  invoice: ["Donation invoice", "វិក្កយបត្រសម្រាប់ការបរិច្ចាគ"],
  donor: ["Donor", "អ្នកបរិច្ចាគ"],
  perItem: ["Donation per item", "ប្រាក់បរិច្ចាគក្នុងមួយមុខ"],
  attachedReceipt: [
    "Your donation has been received. Your receipt is attached.",
    "យើងបានទទួលការបរិច្ចាគរបស់អ្នក។ បង្កាន់ដៃរបស់អ្នកត្រូវបានភ្ជាប់។",
  ],
  attachedFreeReceipt: [
    "No payment was required. Your receipt is attached.",
    "មិនត្រូវការបង់ប្រាក់ទេ។ បង្កាន់ដៃរបស់អ្នកត្រូវបានភ្ជាប់។",
  ],
  emailThanks: [
    "Thank you for your donation. Open your order for collection or delivery details.",
    "សូមអរគុណសម្រាប់ការបរិច្ចាគរបស់អ្នក។ សូមបើកការបញ្ជាទិញ ដើម្បីមើលព័ត៌មានមកយក ឬដឹកជញ្ជូន។",
  ],
  emailPending: [
    "Order received — donation pending",
    "បានទទួលការបញ្ជាទិញ — កំពុងរង់ចាំការបរិច្ចាគ",
  ],
  home: [
    "Order books with a donation. Choose office pickup or delivery at checkout.",
    "បញ្ជាទិញសៀវភៅដោយបរិច្ចាគ។ ជ្រើសរើសមកយកនៅការិយាល័យ ឬការដឹកជញ្ជូននៅពេលបញ្ជាទិញ។",
  ],
} satisfies Record<string, [string, string]>;

export function donationText(locale: Locale, display?: CommerceLocale) {
  const text = commerceText(locale, display);
  return (key: keyof typeof copy) => text(...copy[key]);
}
