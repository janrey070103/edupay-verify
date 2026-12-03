import API from "./client";

export const getAdminSummary = async () => (await API.get("/admin/summary")).data;
export const getEligibilityReport = async (params = {}) => (await API.get("/admin/eligibility", { params })).data;
export const getVerifiedStudents = async (params = {}) => (await API.get("/admin/verified-students", { params })).data;
export const getDepartmentSummary = async () => (await API.get("/admin/department-summary")).data;
