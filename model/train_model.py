"""
train_model.py - fits and checks the three DiaSentinel prediction models on open data,
then writes js/weights.js for the web app.

  1. Diabetes risk model - Pima Indians diabetes data (Smith et al., 1988; US National
     Institute of Diabetes and Digestive and Kidney Diseases): 768 women aged 21 or over
     of Pima heritage. Outcome: diabetes within five years. Zeros that are impossible in
     life (glucose, blood pressure, skin fold, insulin, BMI) are treated as missing.
     This is one population and one sex only: the model card says so plainly.
  2. Medicine-change model and 3. 30-day readmission model - Diabetes 130-US hospitals
     1999-2008 (Strack et al., 2014; UCI Machine Learning Repository, CC BY 4.0):
     101,766 hospital stays. Only each person's first stay is used, and stays ending in
     death or hospice are removed. The medicine-change model is NOT allowed to see any
     diabetes-medicine information (that would simply give the answer away).

Run:  python model/train_model.py
"""
import argparse, os, sys
import numpy as np, pandas as pd
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from train_common import fit_model, write_js

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def pima():
    cols = ["pregnancies", "glucose", "diastolic_bp", "skinfold", "insulin", "bmi", "pedigree", "age", "outcome"]
    d = pd.read_csv(os.path.join(ROOT, "data", "pima_indians_diabetes.csv"), header=None, names=cols)
    X = d[cols[:-1]].copy()
    for c in ["glucose", "diastolic_bp", "skinfold", "insulin", "bmi"]:
        X[c] = X[c].replace(0, np.nan)
    X["glucose"] = (X["glucose"] / 18.016).round(2)      # mg/dL -> mmol/L (2-hour glucose tolerance test)
    X = X.drop(columns=["skinfold", "insulin"])          # mostly missing and rarely measured in practice
    labels = {"pregnancies": "Number of pregnancies", "glucose": "2-hour glucose after a glucose drink (per mmol/L)",
              "diastolic_bp": "Diastolic BP (per mmHg)", "bmi": "BMI (per kg/m2)", "pedigree": "Family history score (diabetes pedigree)",
              "age": "Age (per year)"}
    groups = {"Age": pd.cut(d.age, [0, 34, 200], labels=["21-34", "35 and over"])}
    return fit_model("diabetes_risk", "Risk of developing type 2 diabetes", X, d.outcome, labels, groups,
                     outcome="Diabetes diagnosed within five years",
                     source="Pima Indians diabetes data (Smith et al., 1988), NIDDK via the UCI Machine Learning Repository",
                     note="Women of Pima heritage only, aged 21 or over. Not validated for men, children, or other populations: a teaching example of how narrow data limits a model.")


def hospital():
    d = pd.read_csv(os.path.join(ROOT, "data", "diabetes_130_us_hospitals.csv.gz"), na_values="?", low_memory=False)
    d = d[~d.discharge_disposition_id.isin([11, 13, 14, 19, 20, 21])]       # died or hospice
    d = d.sort_values("encounter_id").drop_duplicates("patient_nbr")         # first stay per person
    age = d.age.str.extract(r"\[(\d+)")[0].astype(float) + 5
    base = pd.DataFrame({
        "age": age, "days_in_hospital": d.time_in_hospital, "lab_tests": d.num_lab_procedures,
        "medicines_count": d.num_medications, "inpatient_last_year": d.number_inpatient,
        "emergency_last_year": d.number_emergency, "outpatient_last_year": d.number_outpatient,
        "diagnoses_count": d.number_diagnoses,
        "hba1c_tested": d.A1Cresult.notna().astype(int), "hba1c_high": d.A1Cresult.isin([">7", ">8"]).astype(int),
        "emergency_admission": (d.admission_type_id == 1).astype(int)})
    labels = {"age": "Age (per year)", "days_in_hospital": "Days in hospital", "lab_tests": "Number of lab tests",
              "medicines_count": "Number of medicines given", "inpatient_last_year": "Hospital stays in the past year",
              "emergency_last_year": "Emergency visits in the past year", "outpatient_last_year": "Outpatient visits in the past year",
              "diagnoses_count": "Number of diagnoses recorded", "hba1c_tested": "HbA1c measured during the stay",
              "hba1c_high": "HbA1c above 7% (53 mmol/mol)", "emergency_admission": "Emergency admission",
              "medicines_changed": "Diabetes medicines changed in hospital", "on_insulin": "On insulin at discharge"}
    groups = {"Sex": d.gender.where(d.gender.isin(["Female", "Male"])),
              "Age": pd.cut(age, [0, 59, 200], labels=["Under 60", "60 and over"]),
              "Ethnic group (as recorded)": d.race.map({"Caucasian": "White", "AfricanAmerican": "Black"}).fillna("Other or not recorded")}
    change = fit_model("medicine_change", "Chance diabetes medicines need changing in hospital", base, (d.change == "Ch").astype(int),
                       labels, groups, export_cases=False,
                       outcome="Diabetes medicines changed during the hospital stay",
                       source="Diabetes 130-US hospitals 1999-2008 (Strack et al., 2014), UCI Machine Learning Repository",
                       note="No diabetes-medicine information is used as an input. When it was (a test run), the score jumped to 0.86 only because it gave the answer away.")
    ra = base.copy()
    ra["medicines_changed"] = (d.change == "Ch").astype(int)
    ra["on_insulin"] = (d.insulin != "No").astype(int)
    readmit = fit_model("readmission", "Chance of readmission within 30 days", ra, (d.readmitted == "<30").astype(int),
                        labels, groups, export_cases=False,
                        outcome="Readmitted to hospital within 30 days",
                        source="Diabetes 130-US hospitals 1999-2008 (Strack et al., 2014), UCI Machine Learning Repository",
                        note="A weak model (published studies on this data report similar results). Shown to guide how closely to follow someone up, never to refuse care.")
    # cohort charts for the analytics tool (the full data is too large to send to the browser)
    def rate(mask_col, by):
        g = pd.DataFrame({"by": by, "y": mask_col}).groupby("by", observed=True)["y"]
        return {str(k): round(float(v) * 100, 1) for k, v in g.mean().items()}
    decade = pd.cut(age, [0, 39, 49, 59, 69, 79, 200], labels=["<40", "40s", "50s", "60s", "70s", "80+"])
    a1c = d.A1Cresult.fillna("Not tested").map({"Not tested": "Not tested", "Norm": "Normal", ">7": "7-8%", ">8": "Over 8%"})
    charts = {"readmit_by_age": rate((d.readmitted == "<30").astype(int), decade),
              "change_by_age": rate((d.change == "Ch").astype(int), decade),
              "readmit_by_a1c": rate((d.readmitted == "<30").astype(int), a1c),
              "change_by_a1c": rate((d.change == "Ch").astype(int), a1c),
              "n_first_stays": int(len(d))}
    return change, readmit, charts


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--js", default=os.path.join(ROOT, "js", "weights.js"))
    a = ap.parse_args(argv)
    print("DiaSentinel models")
    change, readmit, charts = hospital()
    res = {"app": "DiaSentinel", "models": {"diabetes_risk": pima(), "medicine_change": change, "readmission": readmit},
           "hospital_charts": charts}
    write_js(a.js, "APP_WEIGHTS", res, "DiaSentinel model weights, checks and open-data cases")
    return res


if __name__ == "__main__":
    main()
