Deno.serve((_req: Request) => {
  return new Response(JSON.stringify({
    error: "legacy_effect_card_api_retired",
    message: "This legacy endpoint has been retired. Use the rebuilt effect-card system."
  }), {
    status: 410,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "authorization, apikey, content-type",
      "Access-Control-Allow-Methods": "POST, OPTIONS"
    }
  });
});