import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getPesapalToken, getTransactionStatus } from '@/lib/pesapal';

// Require the secret key to bypass RLS and update profiles
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!
);

export async function POST(request: Request) {
  try {
    // Pesapal sends OrderNotificationType, OrderTrackingId, and OrderMerchantReference
    const url = new URL(request.url);
    const orderTrackingId = url.searchParams.get('OrderTrackingId');
    const orderMerchantReference = url.searchParams.get('OrderMerchantReference');
    
    // Sometimes it's in the query params, sometimes in the JSON body. Let's handle both.
    let trackingId = orderTrackingId;
    let merchantReference = orderMerchantReference;

    if (!trackingId) {
      try {
        const body = await request.json();
        trackingId = body.OrderTrackingId;
        merchantReference = body.OrderMerchantReference;
      } catch (e) {
        // Body isn't JSON
      }
    }

    if (!trackingId || !merchantReference) {
      return NextResponse.json({ error: 'Missing tracking ID or reference' }, { status: 400 });
    }

    // 1. Get auth token
    const token = await getPesapalToken();

    // 2. Verify status
    const statusResponse = await getTransactionStatus(token, trackingId);
    
    const statusCode = statusResponse.payment_status_description; // Usually 'Completed', 'Failed', 'Pending'

    if (statusCode === 'Completed') {
      // 3. Update the subscription_orders table
      const { data: orderData, error: fetchError } = await supabase
        .from('subscription_orders')
        .update({ status: 'completed' })
        .eq('merchant_reference', merchantReference)
        .select('*')
        .single();

      if (fetchError) {
        console.error('Failed to update order:', fetchError);
        return NextResponse.json({ error: 'Database error' }, { status: 500 });
      }

      if (orderData) {
        // 4. Upgrade the user's profile
        // Calculate subscription end date based on billing period
        const endDate = new Date();
        if (orderData.billing_period === 'yearly') {
          endDate.setFullYear(endDate.getFullYear() + 1);
        } else {
          endDate.setMonth(endDate.getMonth() + 1);
        }

        const { error: profileError } = await supabase
          .from('profiles')
          .update({
            plan_type: orderData.plan_type,
            subscription_status: 'active',
            billing_period: orderData.billing_period,
            subscription_end_date: endDate.toISOString(),
          })
          .eq('id', orderData.user_id);

        if (profileError) {
          console.error('Failed to update profile:', profileError);
        }
      }
    } else if (statusCode === 'Failed' || statusCode === 'Invalid') {
      await supabase
        .from('subscription_orders')
        .update({ status: 'failed' })
        .eq('merchant_reference', merchantReference);
    }

    // Acknowledge receipt to Pesapal
    return NextResponse.json({ 
      status: 200, 
      message: 'IPN processed successfully' 
    });

  } catch (error: any) {
    console.error('IPN Error:', error);
    return NextResponse.json({ error: error.message || 'Internal server error' }, { status: 500 });
  }
}

// Allow GET for IPN as well, sometimes Pesapal sends GET requests for IPN
export async function GET(request: Request) {
  return POST(request);
}
