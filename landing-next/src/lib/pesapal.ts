export function getPesapalBaseUrl() {
  return process.env.PESAPAL_ENV === 'live' 
    ? 'https://pay.pesapal.com/v3' 
    : 'https://cybqa.pesapal.com/pesapalv3';
}

export async function getPesapalToken() {
  const url = `${getPesapalBaseUrl()}/api/Auth/RequestToken`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      consumer_key: process.env.PESAPAL_CONSUMER_KEY,
      consumer_secret: process.env.PESAPAL_CONSUMER_SECRET,
    }),
    cache: 'no-store'
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get Pesapal token: ${error}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(`Pesapal Error: ${data.error.message}`);
  }
  return data.token;
}

export async function registerIPN(token: string) {
  const url = `${getPesapalBaseUrl()}/api/URLSetup/RegisterIPN`;

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000';
  const ipnUrl = `${appUrl}/api/pesapal/ipn`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify({
      url: ipnUrl,
      ipn_notification_type: 'POST',
    }),
    cache: 'no-store'
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to register IPN: ${error}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(`Pesapal Error: ${data.error.message}`);
  }
  return data.ipn_id;
}

export async function submitOrder(token: string, ipnId: string, orderDetails: any) {
  const url = `${getPesapalBaseUrl()}/api/Transactions/SubmitOrderRequest`;

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    body: JSON.stringify(orderDetails),
    cache: 'no-store'
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to submit order: ${error}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(`Pesapal Error: ${data.error.message}`);
  }
  return data;
}

export async function getTransactionStatus(token: string, orderTrackingId: string) {
  const url = `${getPesapalBaseUrl()}/api/Transactions/GetTransactionStatus?orderTrackingId=${orderTrackingId}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`,
    },
    cache: 'no-store'
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`Failed to get transaction status: ${error}`);
  }

  const data = await response.json();
  if (data.error) {
    throw new Error(`Pesapal Error: ${data.error.message}`);
  }
  return data;
}
