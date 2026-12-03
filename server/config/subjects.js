// The school's subject list. Typing a subject code in Exam Schedule fills in
// the subject title from here; Admin Settings shows the list.
// Codes are matched without regard to case or spaces ("cite1003" = "CITE 1003").
// To add a subject: { code: "ABCD 1234", title: "Subject title" }.
const SUBJECTS = [
  { code: "BUSS 1013", title: "Technopreneurship" },
  { code: "CITE 1003", title: "Computer Programming 1" },
  { code: "CITE 1004", title: "Introduction to Computing" },
  { code: "CITE 1006", title: "Computer Programming 2" },
  { code: "CITE 1011", title: "Information Management" },
  { code: "COSC 1002", title: "Discrete Structures 1 (Discrete Mathematics)" },
  { code: "ENGR 1037", title: "IT Elective 4" },
  { code: "GEDC 1002", title: "The Contemporary World" },
  { code: "GEDC 1003", title: "The Entrepreneurial Mind" },
  { code: "GEDC 1005", title: "Mathematics in the Modern World" },
  { code: "GEDC 1008", title: "Understanding the Self" },
  { code: "GEDC 1009", title: "Ethics" },
  { code: "GEDC 1010", title: "Art Appreciation" },
  { code: "GEDC 1013", title: "Science, Technology, and Society" },
  { code: "GEDC 1016", title: "Purposive Communication" },
  { code: "GEDC 1041", title: "Philippine Popular Culture" },
  { code: "GEDC 1045", title: "Great Books" },
  { code: "INSY 1005", title: "Information Assurance and Security (Data Privacy)" },
  { code: "INSY 1007", title: "Management Information System" },
  { code: "INSY 1010", title: "Information Assurance and Security (Cybersecurity Fundamentals)" },
  { code: "INTE 1005", title: "Network Technology I" },
  { code: "INTE 1006", title: "System Administration and Maintenance 1" },
  { code: "INTE 1010", title: "Integrative Programming 1" },
  { code: "INTE 1013", title: "IT Service Management" },
  { code: "INTE 1020", title: "Quantitative Methods" },
  { code: "INTE 1021", title: "System Integration and Architecture" },
  { code: "INTE 1030", title: "Network Technology 2" },
  { code: "INTE 1031", title: "IT Capstone Project 1" },
  { code: "INTE 1039", title: "IT Capstone Project 2" },
  { code: "INTE 1041", title: "Computer Graphics Programming" },
  { code: "INTE 1049", title: "IT Elective 3" },
  { code: "INTE 1083", title: "Web Systems and Technologies" },
  { code: "INTE 1084", title: "Mobile System and Technologies" },
  { code: "NSTP 1008", title: "National Service Training Program 1" },
  { code: "NSTP 1010", title: "National Service Training Program 2" },
  { code: "PHED 1005", title: "P.E./PATHFIT 1: Movement Competency Training" },
  { code: "PHED 1006", title: "P.E./PATHFIT 2: Exercise-based Fitness Activities" },
  { code: "PHED 1008", title: "P.E./PATHFIT 4: Team Sports" },
  { code: "STIC 1002", title: "Euthenics 1" },
  { code: "STIC 1007", title: "Euthenics 2" },
];

const subjectKey = (value) => String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/** The subject with this code, or null. */
const findSubject = (code) => {
  const key = subjectKey(code);
  return key ? SUBJECTS.find((subject) => subjectKey(subject.code) === key) || null : null;
};

module.exports = { SUBJECTS, findSubject, subjectKey };
