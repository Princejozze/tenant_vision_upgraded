"use client"

import { ReceiptPricing, type ReceiptPlan } from "@/components/ui/receipt-pricing"

const PLANS: ReceiptPlan[] = [
  {
    id: "free",
    name: "Free",
    tagline: "1 property, up to 5 rooms",
    monthly: 0,
    cta: "Get started",
    items: [
      { label: "Properties", value: "1" },
      { label: "Rooms", value: "5" },
      { label: "Android app", value: "Incl." },
      { label: "Web app", value: "Incl." },
    ],
  },
  {
    id: "basic",
    name: "Basic",
    tagline: "3 properties, up to 15 rooms",
    monthly: 10000,
    featured: true,
    cta: "Choose Basic",
    items: [
      { label: "Properties", value: "3" },
      { label: "Rooms", value: "15" },
      { label: "Utilities", value: "Incl." },
      { label: "Overdue tracking", value: "Incl." },
    ],
  },
  {
    id: "pro",
    name: "Pro",
    tagline: "10 properties, up to 60 rooms",
    monthly: 25000,
    cta: "Choose Pro",
    items: [
      { label: "Properties", value: "10" },
      { label: "Rooms", value: "60" },
      { label: "SMS reminders", value: "Incl." },
      { label: "Bulk notifications", value: "Incl." },
    ],
  },
]

const settings = {
  monthsFree: 2,
  startYearly: false,
  showStamp: true,
  showBarcode: true,
  printMs: 460,
  merchant: "Tenant Vision",
  headline: "Start free. Pay when you grow.",
  subline: "Priced per month in Tanzanian shillings. Paying yearly takes 20% off.",
}

export default function Demo(props: Partial<typeof settings>) {
  const s = { ...settings, ...props }
  const [period, setPeriod] = React.useState<"monthly" | "yearly">(s.startYearly ? "yearly" : "monthly")
  const [loadingPlan, setLoadingPlan] = React.useState<string | null>(null)

  const handleSelectPlan = async (plan: ReceiptPlan) => {
    if (plan.id === "free") {
      alert("Free plan selected. No payment required!")
      return
    }

    setLoadingPlan(plan.id)
    try {
      const amount = period === "yearly" ? (plan.monthly * 12) * 0.8 : plan.monthly

      const response = await fetch('/api/pesapal/submit-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          plan_type: plan.id,
          billing_period: period,
          amount: amount,
          email: 'demo@tenantvision.com', // In a real app, get from Supabase auth
          first_name: 'Demo',
          last_name: 'Landlord',
          user_id: '00000000-0000-0000-0000-000000000000', // Mocked user_id
        }),
      })

      const data = await response.json()
      if (data.error) {
        alert(`Error: ${data.error}`)
      } else if (data.redirect_url) {
        window.location.href = data.redirect_url
      }
    } catch (error) {
      console.error(error)
      alert("Failed to initiate payment.")
    } finally {
      setLoadingPlan(null)
    }
  }

  return (
    <div className="bg-transparent flex w-full flex-col items-center justify-center py-8">
      <ReceiptPricing
        key={String(s.startYearly)}
        plans={PLANS}
        currency="TZS"
        locale="en-TZ"
        defaultPeriod={s.startYearly ? "yearly" : "monthly"}
        period={period}
        onPeriodChange={setPeriod}
        onSelectPlan={handleSelectPlan}
        merchant={s.merchant}
        merchantNote="Rent, rooms and tenants"
        orderPrefix="TV"
        monthsFree={s.monthsFree}
        printMs={s.printMs}
        showStamp={s.showStamp}
        showBarcode={s.showBarcode}
      >
        <div className="mx-auto mb-6 max-w-xl text-center">
          <p className="eyebrow-s" style={{ color: "var(--mint, #5EEAD4)", letterSpacing: "0.14em", textTransform: "uppercase", fontSize: "13px", fontWeight: "600", marginBottom: "1rem" }}>Pricing</p>
          <h2 className="text-4xl font-semibold tracking-tight sm:text-5xl" style={{ color: "#fff", marginBottom: "1rem" }}>{s.headline}</h2>
          <p className="mx-auto mt-3 max-w-lg text-base text-pretty" style={{ color: "#7fa9a2" }}>{s.subline}</p>
          {loadingPlan && <p className="mt-4 text-sm text-yellow-400">Redirecting to Pesapal for {loadingPlan}...</p>}
        </div>
      </ReceiptPricing>
    </div>
  )
}
