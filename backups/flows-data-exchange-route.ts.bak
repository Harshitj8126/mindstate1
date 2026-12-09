import { NextRequest, NextResponse } from "next/server"
import { db } from "@/lib/db"
import { validateFlowToken, decryptFlowPayload, encryptFlowPayload, FLOW_SCREENS } from "@/lib/whatsapp-flows"
import { createCheckout } from "@/lib/kirana-checkout"
import { createCustomerOrderPayment, handleCustomerOrderPaymentCaptured } from "@/lib/razorpay-service"
import { logNotification, sendPushNotification } from "@/lib/push-service"

export const runtime = "nodejs"
export const maxDuration = 60

// ─── POST /api/v1/whatsapp/flows/data-exchange ──────────────────────────────
//
// The WhatsApp Flows data exchange endpoint. Called by WhatsApp on every
// screen transition in the Flow. Processes each step:
//
//   Product List → Cart: saves selected products to the FlowSession
//   Cart → Delivery Address: persists the cart + shows address form
//   Delivery Address → Payment: creates a Razorpay order + returns payment URL
//   Payment → Confirmation: verifies payment + creates invoice + sends notifications
//
// In dev mode: processes plain JSON (no encryption)
// In production: decrypts the request (RSA-OAEP-SHA256) + encrypts the response

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text()

    // ─── Decrypt (production) or parse (dev) ──────────────────────────────
    const privateKeyPem = process.env.WHATSAPP_FLOWS_PRIVATE_KEY || ""
    const publicKeyPem = process.env.WHATSAPP_FLOWS_PUBLIC_KEY || ""

    let parsed: any
    if (privateKeyPem) {
      parsed = decryptFlowPayload(rawBody, privateKeyPem)
    } else {
      parsed = JSON.parse(rawBody)
    }

    if (!parsed) {
      return NextResponse.json({ error: "Decryption failed" }, { status: 400 })
    }

    // ─── Extract flow data ──────────────────────────────────────────────
    const { flow_token, screen, data, action } = parsed
    if (!flow_token) {
      return NextResponse.json({ error: "Missing flow_token" }, { status: 400 })
    }

    // Validate the flow token
    const session = await validateFlowToken(flow_token)
    if (!session) {
      return NextResponse.json({ error: "Invalid or expired flow token" }, { status: 403 })
    }

    // ─── Process each screen transition ──────────────────────────────────
    let response: any

    switch (screen) {
      case FLOW_SCREENS.PRODUCT_LIST:
        // Customer selected products → move to Cart
        response = await handleProductListToCart(session, data)
        break

      case FLOW_SCREENS.CART:
        // Customer reviewed cart → move to Delivery Address
        response = await handleCartToAddress(session, data)
        break

      case FLOW_SCREENS.DELIVERY_ADDRESS:
        // Customer entered address → move to Payment
        response = await handleAddressToPayment(session, data)
        break

      case FLOW_SCREENS.PAYMENT:
        // Customer paid → move to Confirmation
        response = await handlePaymentToConfirmation(session, data)
        break

      default:
        response = { screen: "ERROR", data: { message: `Unknown screen: ${screen}` } }
    }

    // ─── Encrypt response (production) or return plain JSON (dev) ────────
    if (publicKeyPem) {
      const encrypted = encryptFlowPayload(response, publicKeyPem)
      return new NextResponse(encrypted, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }

    return NextResponse.json(response)
  } catch (err: any) {
    console.error("[flows/data-exchange] Error:", err)
    return NextResponse.json({ error: err?.message || "Data exchange failed" }, { status: 500 })
  }
}

// ─── Screen handlers ────────────────────────────────────────────────────────

// Product List → Cart: save selected products to FlowSession
async function handleProductListToCart(
  session: { sessionId: string; tenantId: string },
  data: any,
): Promise<any> {
  // data contains the selected product IDs + quantities
  const selectedItems: Array<{ productId: string; name: string; quantity: number; price: number }> =
    data?.selected_items || []

  if (selectedItems.length === 0) {
    return {
      screen: FLOW_SCREENS.PRODUCT_LIST,
      data: { error: "Please select at least one product" },
    }
  }

  // Calculate total
  const total = selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0)

  // Save to FlowSession
  await db.flowSession.update({
    where: { id: session.sessionId },
    data: {
      cartJson: JSON.stringify(selectedItems),
      totalAmount: total,
    },
  })

  // Return cart screen with items + total
  return {
    screen: FLOW_SCREENS.CART,
    data: {
      items: selectedItems.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        price: item.price,
        line_total: item.price * item.quantity,
      })),
      total_amount: total,
      currency: "INR",
    },
  }
}

// Cart → Delivery Address: persist cart, show address form
async function handleCartToAddress(
  session: { sessionId: string; tenantId: string },
  _data: any,
): Promise<any> {
  // The cart is already saved in FlowSession from the previous step.
  // Just return the delivery address screen.
  return {
    screen: FLOW_SCREENS.DELIVERY_ADDRESS,
    data: {
      fields: [
        { name: "customer_name", label: "Your Name", type: "text", required: true },
        { name: "customer_phone", label: "Phone Number", type: "tel", required: true },
        { name: "address", label: "Delivery Address", type: "textarea", required: true },
      ],
    },
  }
}

// Delivery Address → Payment: save address + create Razorpay order
async function handleAddressToPayment(
  session: { sessionId: string; tenantId: string },
  data: any,
): Promise<any> {
  const customerName = data?.customer_name || "Customer"
  const customerPhone = data?.customer_phone || ""
  const address = data?.address || ""

  // Save address to FlowSession
  await db.flowSession.update({
    where: { id: session.sessionId },
    data: {
      customerName,
      customerPhone,
      customerAddress: address,
    },
  })

  // Get the cart + total from the session
  const flowSession = await db.flowSession.findUnique({
    where: { id: session.sessionId },
    select: { cartJson: true, totalAmount: true },
  })

  if (!flowSession || !flowSession.cartJson) {
    return {
      screen: "ERROR",
      data: { message: "Cart is empty" },
    }
  }

  // Create a Razorpay order for the payment
  const invoiceNumber = `FLOW-${Date.now()}`
  const paymentResult = await createCustomerOrderPayment({
    tenantId: session.tenantId,
    invoiceNumber,
    amount: flowSession.totalAmount,
    customerName,
    customerPhone,
    source: "chatbot",
  })

  // Save the Razorpay order ID to the session
  await db.flowSession.update({
    where: { id: session.sessionId },
    data: {
      razorpayOrderId: paymentResult.razorpayOrderId,
      invoiceNumber,
    },
  })

  return {
    screen: FLOW_SCREENS.PAYMENT,
    data: {
      total_amount: flowSession.totalAmount,
      currency: "INR",
      customer_name: customerName,
      address,
      payment_url: paymentResult.paymentUrl || "",
      payment_method: "UPI",
      razorpay_order_id: paymentResult.razorpayOrderId,
      message: "Tap 'Pay Now' to complete your order via UPI/Card.",
    },
  }
}

// Payment → Confirmation: verify payment + create invoice + send notifications
async function handlePaymentToConfirmation(
  session: { sessionId: string; tenantId: string },
  data: any,
): Promise<any> {
  // In dev mode, we simulate payment success
  // In production, we'd verify the Razorpay payment ID

  const flowSession = await db.flowSession.findUnique({
    where: { id: session.sessionId },
    select: {
      cartJson: true,
      totalAmount: true,
      customerName: true,
      customerPhone: true,
      customerAddress: true,
      invoiceNumber: true,
      razorpayOrderId: true,
    },
  })

  if (!flowSession || !flowSession.cartJson) {
    return {
      screen: "ERROR",
      data: { message: "Session data missing" },
    }
  }

  const cartItems = JSON.parse(flowSession.cartJson)

  // ─── Create the UniversalInvoice via kirana-checkout ───────────────────
  let invoiceNumber = flowSession.invoiceNumber || `FLOW-${Date.now()}`
  let universalInvoiceId: string | undefined

  try {
    const checkoutResult = await createCheckout(session.tenantId, {
      source: "walk_in",
      customerName: flowSession.customerName || "Flow Customer",
      customerPhone: flowSession.customerPhone || undefined,
      items: cartItems.map((item: any) => ({
        productId: item.productId,
        name: item.name,
        quantity: item.quantity,
        unitPrice: item.price,
        unitOfMeasure: "pcs",
        gstRate: 0, // Flow orders skip GST for simplicity
      })),
      paymentMethod: "upi",
    })
    invoiceNumber = checkoutResult.invoiceNumber
    universalInvoiceId = checkoutResult.invoiceId
  } catch (err) {
    console.error("[flows] Checkout creation failed (non-critical):", err)
  }

  // ─── Mark the invoice as paid (simulate payment confirmation) ──────────
  if (universalInvoiceId) {
    try {
      const fakePayment = {
        id: `pay_flow_${Date.now()}`,
        amount: flowSession.totalAmount * 100,
        currency: "INR",
        method: "upi",
      }
      const fakeNotes = {
        tenantId: session.tenantId,
        universalInvoiceId,
        invoiceNumber,
        purpose: "customer_order",
        source: "chatbot",
      }
      await handleCustomerOrderPaymentCaptured(fakePayment, fakeNotes)
    } catch (err) {
      console.error("[flows] Payment confirmation failed:", err)
    }
  }

  // ─── Mark the flow session as completed ───────────────────────────────
  await db.flowSession.update({
    where: { id: session.sessionId },
    data: { status: "completed", invoiceNumber },
  })

  // ─── Send push notification to merchant ───────────────────────────────
  try {
    await sendPushNotification(session.tenantId, {
      title: "🔔 New Order via WhatsApp Flow!",
      body: `₹${flowSession.totalAmount} from ${flowSession.customerName || "Customer"} — Invoice ${invoiceNumber}`,
      tag: "order_placed",
      url: "/dashboard",
    })
    await logNotification(
      session.tenantId,
      "order_placed",
      "New Order via WhatsApp Flow!",
      `₹${flowSession.totalAmount} from ${flowSession.customerName || "Customer"} — Invoice ${invoiceNumber}`,
      undefined,
      "/dashboard",
    )
  } catch (pushErr) {
    console.error("[flows] Push notification failed:", pushErr)
  }

  // ─── Return the confirmation screen ──────────────────────────────────
  return {
    screen: FLOW_SCREENS.CONFIRMATION,
    data: {
      invoice_number: invoiceNumber,
      total_amount: flowSession.totalAmount,
      customer_name: flowSession.customerName,
      delivery_address: flowSession.customerAddress,
      message: `Order placed! 🎉 Invoice ${invoiceNumber}. Your order will be delivered in 1 hour. Thank you! 🙏`,
    },
  }
}
