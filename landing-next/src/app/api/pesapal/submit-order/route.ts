import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPesapalToken, registerIPN, submitOrder } from '@/lib/pesapal';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
);

export async function POST(request: Request) {
  try {
    const { plan_type, billing_period, amount, email, first_name, last_name, user_id } = await request.json();

    if (!user_id) {
      return NextResponse.json({ error: 'User ID is required. Please sign in.' }, { status: 401 });
    }

    if (!plan_type || !billing_period || !amount) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // 1. Get Pesapal token
    const token = await getPesapalToken();

    // 2. Register/Get IPN ID
    const ipnId = await registerIPN(token);

    // 3. Create a unique merchant reference (our order ID)
    const merchantReference = `ORD-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
    const callbackUrl = `${appUrl}/payment-success`;

    // 4. Submit Order to Pesapal
    const orderDetails = {
      id: merchantReference,
      currency: 'TZS',
      amount: amount,
      description: `Tenant Vision ${plan_type.toUpperCase()} Plan (${billing_period})`,
      callback_url: callbackUrl,
      notification_id: ipnId,
      billing_address: {
        email_address: email || 'user@example.com',
        phone_number: '', // Can be gathered if required
        first_name: first_name || 'Tenant',
        last_name: last_name || 'Vision User',
      }
    };

    const pesapalResponse = await submitOrder(token, ipnId, orderDetails);

    // 5. Save to Supabase (Pending)
    const { error: dbError } = await supabase.from('subscription_orders').insert({
      user_id: user_id,
      plan_type: plan_type,
      billing_period: billing_period,
      amount: amount,
      merchant_reference: merchantReference,
      pesapal_tracking_id: pesapalResponse.order_tracking_id,
      status: 'pending'
    });

    if (dbError) {
      console.error('Supabase Error:', dbError);
      return NextResponse.json({ error: 'Failed to record order in database' }, { status: 500 });
    }

    return NextResponse.json({ redirect_url: pesapalResponse.redirect_url });

  } catch (error: any) {
    console.error('Submit Order Error:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}
