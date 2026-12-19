import type { Metadata } from "next";
import Image from "next/image";

const MANUAL_PDF = "/manual/dvc-owners-manual-2027.pdf";
const MANUAL_TITLE = "Your DVC Owners Manual";
const MANUAL_DESCRIPTION =
  "A practical guide to understanding your points, planning around deadlines, and knowing your options when you can’t travel.";

export const metadata: Metadata = {
  title: `${MANUAL_TITLE} | HannaDVC`,
  description: MANUAL_DESCRIPTION,
  alternates: { canonical: "/manual" },
  openGraph: {
    title: `${MANUAL_TITLE} | HannaDVC`,
    description: MANUAL_DESCRIPTION,
    url: "https://hannadvc.com/manual",
    type: "website",
    images: [
      {
        url: "/images/dvc-owners-manual-2027-cover.webp",
        width: 1000,
        height: 1415,
        alt: "Cover of The DVC Owner’s Manual, 2027 Edition, by Cristiano and Fernanda",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${MANUAL_TITLE} | HannaDVC`,
    description: MANUAL_DESCRIPTION,
    images: ["/images/dvc-owners-manual-2027-cover.webp"],
  },
};

const topics = [
  "Use Year basics, banking windows, and the bank-by and expiration dates shown in the manual’s calendar.",
  "The manual’s 2027 annual dues examples and how dues fit into the cost of ownership.",
  "Four options for a year you cannot travel: bank points, book for someone else, rent them, or let them expire intentionally.",
  "How resort, timing, and guest demand affect rental value, including the home-resort and other-resort booking windows.",
  "What to consider when an already-booked stay may need to change, plus checklists for before points expire and before renting.",
];

function DownloadManualLink({ location }: { location: "top" | "bottom" }) {
  return (
    <a
      href={MANUAL_PDF}
      download="dvc-owners-manual-2027.pdf"
      data-download-location={location}
      className="inline-flex min-h-14 w-full items-center justify-center rounded-xl bg-[#c9a227] px-6 py-4 text-center text-base font-extrabold !text-[#0a1937] shadow-sm transition hover:bg-[#d8b744] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-4 focus-visible:ring-offset-[#0a1937] sm:w-auto sm:min-w-[320px] sm:text-lg"
    >
      Download the Free Manual
    </a>
  );
}

export default function ManualPage() {
  return (
    <main className="overflow-hidden bg-[#0a1937] text-[#faf7f0]">
      <section className="mx-auto grid w-full max-w-6xl items-center gap-10 px-5 pb-16 pt-10 sm:px-8 sm:pb-20 sm:pt-14 lg:grid-cols-[minmax(0,1.2fr)_minmax(260px,0.8fr)] lg:gap-16 lg:px-10 lg:pb-24 lg:pt-16">
        <div className="order-2 lg:order-1">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d9b547] sm:text-sm">
            Free guide for DVC owners · 2027 edition
          </p>
          <h1 className="mt-4 max-w-[15ch] font-display text-4xl font-semibold leading-[1.08] !text-white sm:text-5xl lg:text-[3.5rem]">
            {MANUAL_TITLE}
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-8 text-[#dce1eb] sm:text-xl sm:leading-8">
            {MANUAL_DESCRIPTION}
          </p>
          <div className="mt-7">
            <DownloadManualLink location="top" />
          </div>
          <p className="mt-3 text-sm text-[#b4becd]">
            PDF · No login or email required · 2027 edition
          </p>
        </div>

        <figure className="order-1 mx-auto w-full max-w-[270px] lg:order-2 lg:max-w-[360px]">
          <Image
            src="/images/dvc-owners-manual-2027-cover.webp"
            alt="The DVC Owner’s Manual, 2027 Edition, with a Beach Club Villas sunset cover"
            width={1000}
            height={1415}
            priority
            sizes="(max-width: 1023px) 270px, 360px"
            className="h-auto w-full rounded-[3px] border border-[#c9a227]/60 shadow-[0_24px_70px_rgba(0,0,0,0.42)]"
          />
          <figcaption className="sr-only">
            Preview of the actual downloadable manual cover.
          </figcaption>
        </figure>
      </section>

      <section className="border-y border-white/10 bg-[#0d1e40]">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:px-8 sm:py-16 lg:grid-cols-[1fr_1.1fr] lg:gap-16 lg:px-10">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d9b547]">
              What’s inside
            </p>
            <h2 className="mt-3 font-display text-3xl font-semibold leading-tight !text-white sm:text-4xl">
              Practical guidance for the points you own
            </h2>
          </div>
          <ul className="space-y-4">
            {topics.map((topic) => (
              <li key={topic} className="flex gap-3 text-base leading-7 text-[#e8ecf4] sm:text-lg">
                <span aria-hidden="true" className="mt-[11px] h-2 w-2 shrink-0 rounded-full bg-[#c9a227]" />
                <span>{topic}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-5 py-14 sm:px-8 sm:py-20">
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#d9b547]">
          A note from the authors
        </p>
        <h2 className="mt-3 font-display text-3xl font-semibold !text-white sm:text-4xl">
          From our family to yours
        </h2>
        <div className="mt-6 space-y-4 text-base leading-7 text-[#dce1eb] sm:text-lg sm:leading-8">
          <p>
            Cristiano and Fernanda have owned DVC points since 2012. In the manual’s introduction, they share how busy work left them with points they could not use—and how managing a rental themselves meant keeping up with messages, dates, payments, contracts, and a banking deadline.
          </p>
          <p>
            That experience led them to build HannaDVC around clear steps: owners submit points, review a proposed match and payout, and make the reservation, with the contract and guest payment handled through the platform. This manual brings together the deadlines, dues, and options they wanted to have in one place.
          </p>
        </div>
        <p className="mt-5 text-sm font-semibold text-white">Cristiano &amp; Fernanda · HannaDVC</p>
      </section>

      <section className="border-t border-white/10 bg-[#0d1e40] px-5 py-12 text-center sm:px-8 sm:py-16">
        <h2 className="mx-auto max-w-2xl font-display text-3xl font-semibold !text-white sm:text-4xl">
          Keep your points and deadlines in view.
        </h2>
        <p className="mx-auto mt-3 max-w-xl text-base leading-7 text-[#dce1eb]">
          Download the 2027 manual and keep it with your membership documents.
        </p>
        <div className="mt-7">
          <DownloadManualLink location="bottom" />
        </div>
        <p className="mt-3 text-sm text-[#b4becd]">Free PDF · No login or email required</p>
      </section>
    </main>
  );
}
