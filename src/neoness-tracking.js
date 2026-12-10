document.addEventListener("DOMContentLoaded", function () {
  initCtaTracking();
  initFormContactTracking();
  initFormPopUpTracking();
  initFaqTracking();
  console.log("tracking initialized");
});

function initCtaTracking() {
  console.log("initiated");
  document.querySelectorAll("[data-track-placement]").forEach((el) => {
    el.addEventListener("click", function () {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: "cta",
        cta_name: el.textContent.trim(),
        cta_url: el.getAttribute("href") || "",
        cta_id: el.getAttribute("data-track-placement"),
      });
    });
  });
}

function initFormContactTracking() {
  document.querySelectorAll('form[name="wf-form-n8nflow"]').forEach(
    function (form) {
      form.addEventListener("submit", function (e) {
        // e.preventDefault();
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({
          "event": "generate_lead",
          // 'user_id': 'XBROER2456',
          "raison": form.querySelector('[name="reason_for_contact"]')?.value,
          "club_souhaite": form.querySelector('[name="store_id"]')?.value,
          "user_data": {
            "email": form.querySelector('[name="email"]')?.value,
            "phone_number": form.querySelector('[name="phone_number"]')?.value,
            "address": {
              "first_name": form.querySelector('[name="first_name"]')?.value,
              "last_name": form.querySelector('[name="last_name"]')?.value,
              // 'street': '9 rue du delta',
              // 'city': 'Paris',
              // 'postal_code': '75009',
              // 'country': 'FR'
            },
          },
        });
      });
    },
  );
}
function initFormPopUpTracking() {
  document.querySelectorAll('form[name="wf-form-n8n_flow"]').forEach(
    function (form) {
      form.addEventListener("submit", function (e) {
        // e.preventDefault();
        console.log("initpopupform");
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({
          "event": "generate_lead",
          // 'user_id': 'XBROER2456',
          // "raison": form.querySelector('[name="reason_for_contact"]').value,
          "club_souhaite": form.querySelector('[name="store_id"]')?.value,
          "user_data": {
            "email": form.querySelector('[name="email"]')?.value,
            "phone_number": form.querySelector('[name="phone_number"]')?.value,
            "address": {
              "first_name": form.querySelector('[name="first_name"]')?.value,
              "last_name": form.querySelector('[name="last_name"]')?.value,
              // 'street': '9 rue du delta',
              // 'city': 'Paris',
              // 'postal_code': '75009',
              // 'country': 'FR'
            },
          },
        });
      });
    },
  );
}

function initFaqTracking() {
  document.querySelectorAll("[data-track-question]").forEach(function (el) {
    el.addEventListener("click", function () {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({
        event: "faq",
        question: el.textContent.trim(),
      });
    });
  });
}
