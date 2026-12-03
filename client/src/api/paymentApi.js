import API from "./client";

export const getPayments = async (params = {}) => {
  const res = await API.get("/payments", { params });
  return res.data;
};

export const getPaymentSummary = async () => {
  const res = await API.get("/payments/summary");
  return res.data;
};

export const uploadPayment = async (formData) => {
  const res = await API.post("/payments", formData, {
    headers: { "Content-Type": "multipart/form-data" },
  });
  return res.data;
};


// Reads a receipt before it is submitted: returns the amount and reference found
// on it and a draftId to submit that same reading.
export const readReceipt = async (formData) => (await API.post("/payments/read", formData, {
  headers: { "Content-Type": "multipart/form-data" },
})).data;
